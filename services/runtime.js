// One "runtime" per workspace: its newest reading, its live feed and its stored history.
//   - the PHYSICAL Arduino feeds exactly one workspace: the device owner (see refreshDevice)
//   - every other workspace gets its own virtual device (demo feed) so its data is separate and new
// Everything that used to be global (latest reading, alerts, energy...) is now looked up by workspace id.
const { EventEmitter } = require('events');
const Admin = require('../models/Admin');
const Reading = require('../models/Reading');
const energyStore = require('./energyStore');
const settings = require('./settings');
const serialReader = require('./serialReader');
const demoDevice = require('./demoDevice');

const SAVE_EVERY = Number(process.env.SAVE_INTERVAL_MS) || 5000;
const DEMO_ON = String(process.env.DEMO_FEED || 'on').trim().toLowerCase() !== 'off';
const IDLE_MS = 30 * 60 * 1000;        // a demo feed pauses when nobody has used the workspace for 30 min

// 'reading' (ws, latest) and 'alert' (ws, { values, trippedNow }), 'demo-stopped' (ws)
const events = new EventEmitter();
events.setMaxListeners(0);

const rts = new Map();   // ws -> { latest, lastSave, demo, touched }
let deviceWs = null;

const entry = (ws) => {
  ws = String(ws);
  if (!rts.has(ws)) rts.set(ws, { latest: null, lastSave: 0, demo: null, touched: Date.now() });
  return rts.get(ws);
};

/* ---------- who owns the physical Arduino ---------- */
async function refreshDevice() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const a = email
    ? await Admin.findOne({ email }).select('_id').lean()
    : await Admin.findOne().sort({ createdAt: 1 }).select('_id').lean();
  const id = a ? String(a._id) : null;
  if (id !== deviceWs) {
    if (id) stopDemo(id);        // a workspace that becomes the device owner stops using the virtual device
    deviceWs = id;
  }
  if (id) await settings.ensure(id);
  return id;
}
const deviceWorkspace = () => deviceWs;
const isDevice = (ws) => !!deviceWs && String(ws) === deviceWs;

/* ---------- alarm limits -> physical Arduino (automatic) ----------
   The Arduino sounds its buzzer using the limits from the Settings tab:
   VH = overvoltage, VL = undervoltage, VM = ignore voltage below, OC = overcurrent.
   The Arduino prints the limits it is using ("Limits:" line) every second. Whenever they differ
   from the Settings tab (settings saved, Arduino reset or replugged) they are sent again. */
let limitsAt = 0;
let limitsBusy = false;
const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01;
function syncLimits(ws) {
  if (limitsBusy) return;
  const s = settings.get(ws);
  const want = { VH: s.vHigh, VL: s.vLow, VM: s.vMinValid, OC: s.overcurrent };
  const got = serialReader.getReportedLimits();
  if (got && Object.keys(want).every((k) => same(want[k], got[k]))) return;   // already in use
  const wait = got ? 3000 : 10000;   // no "Limits:" line yet (or an older sketch): retry slower
  if (Date.now() - limitsAt < wait) return;
  limitsAt = Date.now();
  limitsBusy = true;
  (async () => {
    for (const [k, v] of Object.entries(want)) await serialReader.sendCommand(`${k}${v}`);
  })().catch(() => {}).finally(() => { limitsBusy = false; });
}
// Push the limits right now (called when Settings are saved) instead of waiting for the retry timer
function pushLimits(ws) {
  if (!isDevice(ws)) return;
  limitsAt = 0;
  syncLimits(ws);
}

// For the Settings page: are the Arduino's buzzer limits the same as the Settings tab?
function limitsStatus(ws) {
  if (!isDevice(ws)) return { device: false };
  const s = settings.get(ws);
  const want = { VH: s.vHigh, VL: s.vLow, VM: s.vMinValid, OC: s.overcurrent };
  const got = serialReader.getReportedLimits();
  const connected = !!serialReader.getSerialStatus().connected;
  const synced = !!got && Object.keys(want).every((k) => same(want[k], got[k]));
  return { device: true, connected, synced, reported: got, wanted: want, reply: serialReader.getLastReply() };
}
// over/undervoltage and overcurrent are notified by the anomaly detector (with the measured value)
const notifiedByAnomaly = (a) => /VOLTAGE|OVERCURRENT/i.test(String(a || ''));

/* ---------- one reading arrives (from the Arduino or a virtual device) ---------- */
async function ingest(ws, values) {
  ws = String(ws);
  await settings.ensure(ws);
  const rt = entry(ws);
  const prev = rt.latest;
  rt.latest = { ...values, timestamp: new Date() };

  events.emit('reading', ws, rt.latest);   // anomaly detection + load manager listen to this
  if (isDevice(ws)) syncLimits(ws);

  if (prev) {
    const trippedNow = [1, 2].filter((n) => values['status' + n] === 'TRIPPED' && prev['status' + n] !== 'TRIPPED');
    // trips use this instant alert; voltage/overcurrent alarms are sent by the anomaly detector
    const alarmNow = values.alarm !== 'NORMAL' && prev.alarm === 'NORMAL' && !notifiedByAnomaly(values.alarm);
    if (trippedNow.length || alarmNow) events.emit('alert', ws, { values, trippedNow });
  }

  const now = Date.now();
  if (now - rt.lastSave >= SAVE_EVERY) {
    rt.lastSave = now;
    try { await Reading.create({ ws, ...values }); }
    catch (e) { console.error('MongoDB save failed:', e.message); }
    energyStore.add(ws, values).catch((e) => console.error('Energy rollup failed:', e.message));
  }
}

/* ---------- virtual devices ---------- */
async function startDemo(ws) {
  const rt = entry(ws);
  if (rt.demo) { rt.demo.start(); return; }
  // continue from the workspace's last stored energy counters
  const last = await Reading.findOne({ ws }).sort({ createdAt: -1 }).select('energy1 energy2').lean();
  if (rt.demo) return;   // another request started it while we were reading
  rt.demo = demoDevice.create({
    onValues: (v) => ingest(ws, v),
    energy: { e1: (last && last.energy1) || 0, e2: (last && last.energy2) || 0 },
  });
  rt.demo.start();
}

function stopDemo(ws) {
  const rt = rts.get(String(ws));
  if (rt && rt.demo) {
    rt.demo.stop();
    rt.demo = null;
    events.emit('demo-stopped', String(ws));
  }
}

// called for every signed-in request of a workspace: loads its settings and wakes its live feed
async function ensure(ws) {
  if (!ws) return;
  ws = String(ws);
  const rt = entry(ws);
  rt.touched = Date.now();
  await settings.ensure(ws);
  if (!isDevice(ws) && DEMO_ON && !(rt.demo && rt.demo.running)) await startDemo(ws);
}

function sweepIdle() {
  const now = Date.now();
  for (const [ws, rt] of rts) if (rt.demo && now - rt.touched > IDLE_MS) stopDemo(ws);
}

/* ---------- lookups used by pages, API and services ---------- */
const getLatest = (ws) => (rts.get(String(ws)) || {}).latest || null;

function serialStatus(ws) {
  if (isDevice(ws)) return serialReader.getSerialStatus();
  const rt = rts.get(String(ws));
  if (rt && rt.demo && rt.demo.running) return { connected: true, port: 'Demo feed', demo: true, error: null };
  return { connected: false, port: null, error: 'No device is linked to this account.' };
}

function sendCommand(ws, cmd) {
  if (isDevice(ws)) return serialReader.sendCommand(cmd);
  const rt = rts.get(String(ws));
  if (rt && rt.demo) return rt.demo.command(cmd);
  return Promise.reject(new Error('No device is linked to this account'));
}

// workspaces that currently produce data (used by the "device offline" check)
const liveWorkspaces = () => [...rts.entries()]
  .filter(([ws, rt]) => rt.latest && (isDevice(ws) || (rt.demo && rt.demo.running)))
  .map(([ws]) => ws);

function start() {
  serialReader.setSink((values) => (deviceWs ? ingest(deviceWs, values) : null));
  setInterval(sweepIdle, 60 * 1000).unref();
}

module.exports = {
  events, start, refreshDevice, deviceWorkspace, isDevice, ingest, ensure,
  getLatest, serialStatus, sendCommand, liveWorkspaces, stopDemo, pushLimits, limitsStatus,
};
