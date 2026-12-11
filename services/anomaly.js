// Threshold-based detection of abnormal conditions + event logging.
// Detects: overvoltage, undervoltage, overcurrent, protection trips, excessive power,
// excessive continuous consumption, power spikes and "Arduino offline".
const runtime = require('./runtime');
const Event = require('../models/Event');
const settings = require('./settings');
const notifier = require('./notifier');

const CLEAR_MS = 15000;       // a condition must be gone this long before the event is closed

// detector state is kept per workspace, so one account's alerts never touch another's
const states = new Map();     // workspace -> { active, pending, recent, lastSpikeAt }
const st = (ws) => {
  ws = String(ws);
  if (!states.has(ws)) states.set(ws, { active: new Map(), pending: new Map(), recent: [], lastSpikeAt: 0 });
  return states.get(ws);
};

const n2 = (v) => Number(v) || 0;

async function notify(ws, c) {
  if (c.severity === 'info' || c.notify === false) return;
  try { await notifier.broadcast(ws, `ALERT Smart Energy: ${c.message}`); } catch (e) { /* ignore */ }
}

async function openEvent(ws, c, now) {
  const rec = { id: null, lastTrue: now };
  st(ws).active.set(c.key, rec);
  try {
    const ev = await Event.create({
      ws, type: c.type, severity: c.severity, load: c.load || 0, message: c.message,
      value: c.value, threshold: c.threshold, startedAt: new Date(now),
    });
    rec.id = ev._id;
  } catch (e) { console.error('Event save failed:', e.message); }
  notify(ws, c);
}

async function closeEvent(ws, key) {
  const { active } = st(ws);
  const rec = active.get(key);
  active.delete(key);
  if (rec && rec.id) {
    try { await Event.updateOne({ _id: rec.id }, { resolvedAt: new Date() }); } catch (e) { /* ignore */ }
  }
}

function update(ws, c, now) {
  const { active, pending } = st(ws);
  const rec = active.get(c.key);
  if (c.on) {
    if (rec) { rec.lastTrue = now; return; }
    if (!pending.has(c.key)) pending.set(c.key, now);
    const hold = c.holdMs !== undefined ? c.holdMs : settings.get(ws).holdSec * 1000;
    if (now - pending.get(c.key) >= hold) { pending.delete(c.key); openEvent(ws, c, now); }
  } else {
    pending.delete(c.key);
    if (rec && now - rec.lastTrue >= CLEAR_MS) closeEvent(ws, c.key);
  }
}

function conditions(l, s) {
  const c = [];
  const v = n2(l.voltage);
  const vOk = v >= s.vMinValid;     // ignore a sensor that reads nothing
  c.push({ key: 'overvoltage', type: 'overvoltage', severity: 'warning', load: 0, on: vOk && v > s.vHigh, value: v, threshold: s.vHigh,
    message: `Overvoltage: ${v.toFixed(1)} V (limit ${s.vHigh} V)` });
  c.push({ key: 'undervoltage', type: 'undervoltage', severity: 'warning', load: 0, on: vOk && v < s.vLow, value: v, threshold: s.vLow,
    message: `Undervoltage: ${v.toFixed(1)} V (limit ${s.vLow} V)` });

  let total = 0;
  for (const n of [1, 2]) {
    const i = n2(l['current' + n]);
    const p = n2(l['power' + n]);
    total += p;
    c.push({ key: 'overcurrent' + n, type: 'overcurrent', severity: 'critical', load: n, on: i >= s.overcurrent, value: i, threshold: s.overcurrent,
      message: `Overcurrent on Load ${n}: ${i.toFixed(2)} A (limit ${s.overcurrent} A)` });
    // the instant trip alert is already sent by the notifier, so no second message here
    c.push({ key: 'trip' + n, type: 'trip', severity: 'critical', load: n, on: l['status' + n] === 'TRIPPED', holdMs: 0, notify: false,
      message: `Load ${n} tripped by the Arduino overcurrent protection` });
    c.push({ key: 'continuous' + n, type: 'continuous_consumption', severity: 'warning', load: n, on: p > s.loadPower,
      holdMs: s.continuousMin * 60000, value: p, threshold: s.loadPower,
      message: `Excessive continuous consumption on Load ${n}: above ${s.loadPower} VA for ${s.continuousMin} min` });
  }
  c.push({ key: 'excessive_power', type: 'excessive_power', severity: 'warning', load: 0, on: total > s.totalPower, value: total, threshold: s.totalPower,
    message: `Excessive power: ${total.toFixed(1)} VA (limit ${s.totalPower} VA)` });
  return { list: c, total };
}

async function oneShot(ws, type, severity, message, value, threshold) {
  const now = new Date();
  try { await Event.create({ ws, type, severity, load: 0, message, value, threshold, startedAt: now, resolvedAt: now }); }
  catch (e) { console.error('Event save failed:', e.message); }
  notify(ws, { severity, message });
}

function checkSpike(ws, total, now, s) {
  const state = st(ws);
  const recent = state.recent;
  if (recent.length >= 5) {
    const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
    const limit = avg * (1 + s.spikePct / 100);
    if (avg >= 5 && total - avg >= s.spikeMinVA && total > limit && now - state.lastSpikeAt > 60000) {
      state.lastSpikeAt = now;
      oneShot(ws, 'power_spike', 'warning', `Power spike: ${total.toFixed(1)} VA (recent average ${avg.toFixed(1)} VA)`, total, limit);
    }
  }
  recent.push(total);
  if (recent.length > 10) recent.shift();
}

function onReading(ws, l) {
  const s = settings.get(ws);
  const now = Date.now();
  const { list, total } = conditions(l, s);
  list.forEach((c) => update(ws, c, now));
  checkSpike(ws, total, now, s);
}

function checkOffline() {
  for (const ws of runtime.liveWorkspaces()) {
    const l = runtime.getLatest(ws);
    if (!l) continue;   // nothing received yet: the pages already say "waiting for data"
    const age = Date.now() - new Date(l.timestamp).getTime();
    update(ws, { key: 'offline', type: 'device_offline', severity: 'critical', load: 0, on: age > 15000, holdMs: 0,
      message: 'No data from the Arduino for more than 15 seconds' }, Date.now());
  }
}

// a paused virtual device is not an outage: close its open alerts and forget its detector state
async function reset(ws) {
  const { active } = st(ws);
  for (const key of [...active.keys()]) await closeEvent(ws, key);
  states.delete(String(ws));
}

async function start() {
  try { await Event.updateMany({ resolvedAt: null }, { resolvedAt: new Date() }); } catch (e) { /* ignore */ }
  runtime.events.on('reading', onReading);
  runtime.events.on('demo-stopped', (ws) => { reset(ws).catch(() => {}); });
  setInterval(checkOffline, 5000);
  console.log('Anomaly detection running');
}

module.exports = { start, conditions, update, checkSpike, reset, _states: states };
