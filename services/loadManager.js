// Priority-based load management.
// If the total power stays above the limit, the LOWEST-priority load that is ON is switched OFF
// (using the remote OFF command). When there is room again, it is released (ALLOW) - the load
// then runs only if its physical switch is still ON.
const runtime = require('./runtime');
const Event = require('../models/Event');
const settings = require('./settings');
const notifier = require('./notifier');

// one manager state per workspace
const states = new Map();   // ws -> { shed: Map(load -> { power }), overSince, underSince, lastActionAt, busy }
const stateOf = (ws) => {
  ws = String(ws);
  if (!states.has(ws)) states.set(ws, { shed: new Map(), overSince: 0, underSince: 0, lastActionAt: 0, busy: false });
  return states.get(ws);
};
const COOLDOWN_MS = 15000;   // wait after any action so the readings can settle

async function log(ws, type, load, message) {
  const now = new Date();
  try { await Event.create({ ws, type, severity: 'warning', load, message, startedAt: now, resolvedAt: now }); }
  catch (e) { console.error('Event save failed:', e.message); }
  try { await notifier.broadcast(ws, `Smart Energy: ${message}`); } catch (e) { /* ignore */ }
}

// pure decision helper (easy to test): which load should be shed?
function pickToShed(status, power, priority) {
  const cands = [1, 2].filter((n) => status[n] === 'ON');
  cands.sort((a, b) => priority[b] - priority[a] || power[b] - power[a]);   // lowest importance first
  return cands.length ? cands[0] : null;
}

async function onReading(ws, l, now = Date.now()) {
  const S = stateOf(ws);
  const { shed } = S;
  if (S.busy) return;
  S.busy = true;
  try {
    const s = settings.get(ws);
    const m = s.manager;

    // forget loads that are no longer remotely switched off (user pressed Allow, or switch cycled)
    for (const n of [...shed.keys()]) if (l['status' + n] !== 'REMOTE_OFF') shed.delete(n);

    if (!m.enabled || !runtime.serialStatus(ws).connected) { S.overSince = 0; S.underSince = 0; return; }

    const power = { 1: Number(l.power1) || 0, 2: Number(l.power2) || 0 };
    const status = { 1: l.status1, 2: l.status2 };
    const priority = { 1: m.priority1, 2: m.priority2 };
    const total = power[1] + power[2];

    if (total > s.totalPower) {
      S.underSince = 0;
      if (!S.overSince) S.overSince = now;
      if (now - S.overSince >= m.shedDelaySec * 1000 && now - S.lastActionAt >= COOLDOWN_MS) {
        const n = pickToShed(status, power, priority);
        if (n) {
          S.lastActionAt = now;
          S.overSince = 0;
          await runtime.sendCommand(ws, 'OFF' + n);
          shed.set(n, { power: power[n] });
          await log(ws, 'load_shed', n, `Load management: Load ${n} (priority ${priority[n]}) switched OFF because total power ${total.toFixed(1)} VA is above ${s.totalPower} VA`);
        }
      }
    } else {
      S.overSince = 0;
      if (m.autoRestore && shed.size) {
        const n = [...shed.keys()].sort((a, b) => priority[a] - priority[b])[0];   // most important first
        if (total + shed.get(n).power < s.totalPower * 0.9) {
          if (!S.underSince) S.underSince = now;
          if (now - S.underSince >= m.restoreAfterSec * 1000 && now - S.lastActionAt >= COOLDOWN_MS) {
            S.lastActionAt = now;
            S.underSince = 0;
            await runtime.sendCommand(ws, 'ALLOW' + n);
            shed.delete(n);
            await log(ws, 'load_restored', n, `Load management: Load ${n} released again, total power is back below ${s.totalPower} VA`);
          }
        } else S.underSince = 0;
      }
    }
  } catch (e) {
    console.error('Load manager error:', e.message);
  } finally { S.busy = false; }
}

function start() {
  runtime.events.on('reading', (ws, l) => { onReading(ws, l); });
  console.log('Load manager ready (switch it on in Settings)');
}

module.exports = { start, onReading, pickToShed, _states: states };
