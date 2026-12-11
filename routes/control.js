const router = require('express').Router();
const runtime = require('../services/runtime');
const ControlLog = require('../models/ControlLog');
const Event = require('../models/Event');

const COMMANDS = {
  off:   { '1': 'OFF1',   '2': 'OFF2',   all: 'OFFALL' },
  allow: { '1': 'ALLOW1', '2': 'ALLOW2', all: 'ALLOWALL' },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Did the Arduino report the new state in a reading that arrived AFTER we sent the command?
function confirmed(ws, action, load, sentAt) {
  const l = runtime.getLatest(ws);
  if (!l || new Date(l.timestamp).getTime() <= sentAt) return false;
  const loads = load === 'all' ? [1, 2] : [Number(load)];
  return loads.every((n) => (action === 'off' ? l['status' + n] !== 'ON' : l['status' + n] !== 'REMOTE_OFF'));
}

router.post('/', async (req, res) => {
  const load = String(req.body.load || '');
  const action = String(req.body.action || '');
  const command = COMMANDS[action] && COMMANDS[action][load];
  if (!command) return res.status(400).json({ ok: false, error: 'Unknown command.' });

  // owner or an authorised user: must be allowed for EVERY load the command touches
  const allowed = req.access.controlLoads;
  const needed = load === 'all' ? [1, 2] : [Number(load)];
  if (!needed.every((n) => allowed.includes(n))) {
    return res.status(403).json({ ok: false, error: 'You are not authorised to control this load.' });
  }

  if (!runtime.serialStatus(req.ws).connected) {
    return res.status(503).json({ ok: false, error: 'No device is connected to this account.' });
  }

  const sentAt = Date.now();
  try {
    await runtime.sendCommand(req.ws, command);
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Could not send the command: ' + e.message });
  }

  let ok = false;
  for (let i = 0; i < 16 && !ok; i++) {          // wait up to ~4 s for the Arduino to confirm
    await sleep(250);
    ok = confirmed(req.ws, action, load, sentAt);
  }

  const who = req.session.user;
  const what = load === 'all' ? 'the whole system' : `Load ${load}`;
  try {
    await ControlLog.create({ ws: req.ws, userName: who.name, userEmail: who.email, load, action, command, confirmed: ok });
    const now = new Date();
    await Event.create({
      ws: req.ws, type: action === 'off' ? 'remote_off' : 'remote_allow', severity: 'info', load: load === 'all' ? 0 : Number(load),
      message: `${who.name} ${action === 'off' ? 'switched OFF' : 'released'} ${what} from the website${ok ? '' : ' (not yet confirmed)'}`,
      startedAt: now, resolvedAt: now,
    });
  } catch (e) { console.error('Control log save failed:', e.message); }

  let message;
  if (ok) message = action === 'off' ? `${what} is now OFF.` : `${what} released. It runs again only if its physical switch is ON.`;
  else message = 'Command sent to the Arduino. Waiting for it to confirm...';
  res.json({ ok: true, confirmed: ok, message });
});

module.exports = router;
