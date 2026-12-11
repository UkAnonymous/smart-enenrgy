const router = require('express').Router();
const settings = require('../services/settings');
const runtime = require('../services/runtime');
const METRICS = require('../config/metrics');

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const back = (res, kind, msg) => res.redirect('/settings?' + kind + '=' + encodeURIComponent(msg));

// what the form shows (flat names; m_ = load management)
const SECTIONS = [
  { title: '💰 Electricity cost', fields: [
    { name: 'tariff', label: 'Price per kWh', type: 'number', step: '0.01', hint: 'Used for every cost figure (flat rate).' },
    { name: 'currency', label: 'Currency symbol', type: 'text', hint: 'For example ₹, $ or €.' } ] },
  { title: '⚡ Voltage limits', fields: [
    { name: 'vHigh', label: 'Overvoltage above (V)', type: 'number', step: '1', hint: 'Alert when the supply voltage is higher than this.' },
    { name: 'vLow', label: 'Undervoltage below (V)', type: 'number', step: '1', hint: 'Alert when the supply voltage is lower than this.' },
    { name: 'vMinValid', label: 'Ignore voltage below (V)', type: 'number', step: '1', hint: 'A voltage sensor reading less than this is treated as "not reading" and ignored (e.g. not calibrated yet).' } ] },
  { title: '🔌 Current and power limits', fields: [
    { name: 'overcurrent', label: 'Overcurrent at (A per load)', type: 'number', step: '0.1', hint: 'Warning level. The Arduino itself trips a load at 2 A.' },
    { name: 'totalPower', label: 'Total power limit (VA)', type: 'number', step: '1', hint: 'All loads together. Above this = "excessive power" (and load management acts).' },
    { name: 'loadPower', label: 'Power limit per load (VA)', type: 'number', step: '1', hint: 'Used for the continuous-consumption alert.' },
    { name: 'continuousMin', label: 'Continuous consumption after (minutes)', type: 'number', step: '1', hint: 'A load above its power limit for this long raises an alert.' },
    { name: 'spikePct', label: 'Power spike: jump over average (%)', type: 'number', step: '1', hint: 'Sudden increase compared to the last 10 readings.' },
    { name: 'spikeMinVA', label: 'Power spike: at least (VA)', type: 'number', step: '1', hint: 'Ignore small jumps.' },
    { name: 'holdSec', label: 'Alert only after (seconds)', type: 'number', step: '1', hint: 'A condition must last this long before an alert is raised (avoids false alarms).' } ] },
  { title: '🧠 Priority-based load management', fields: [
    { name: 'm_enabled', label: 'Switch loads off automatically when total power is too high', type: 'checkbox', hint: 'Uses the remote OFF command, so the updated Arduino sketch is required.' },
    { name: 'm_priority1', label: 'Load 1 priority', type: 'priority', hint: 'High loads are kept the longest.' },
    { name: 'm_priority2', label: 'Load 2 priority', type: 'priority', hint: 'Low loads are switched off first.' },
    { name: 'm_shedDelaySec', label: 'Switch off after overload lasts (seconds)', type: 'number', step: '1', hint: '' },
    { name: 'm_autoRestore', label: 'Release switched-off loads automatically', type: 'checkbox', hint: 'Only loads that this feature switched off are released, and only if their physical switch is still ON.' },
    { name: 'm_restoreAfterSec', label: 'Release after power stays low (seconds)', type: 'number', step: '1', hint: '' } ] },
];

const flat = (s) => ({
  tariff: s.tariff, currency: s.currency, vHigh: s.vHigh, vLow: s.vLow, vMinValid: s.vMinValid,
  overcurrent: s.overcurrent, totalPower: s.totalPower, loadPower: s.loadPower, continuousMin: s.continuousMin,
  spikePct: s.spikePct, spikeMinVA: s.spikeMinVA, holdSec: s.holdSec,
  m_enabled: s.manager.enabled, m_priority1: s.manager.priority1, m_priority2: s.manager.priority2,
  m_shedDelaySec: s.manager.shedDelaySec, m_autoRestore: s.manager.autoRestore, m_restoreAfterSec: s.manager.restoreAfterSec,
});

const num = (v, min, max, def) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

router.get('/', wrap(async (req, res) => {
  res.render('settings', {
    metrics: METRICS, active: 'settings', sections: SECTIONS, values: flat(settings.get(req.ws)), limits: runtime.limitsStatus(req.ws),
    ok: String(req.query.ok || ''), err: String(req.query.err || ''),
  });
}));

router.post('/', wrap(async (req, res) => {
  const b = req.body;
  const cur = settings.get(req.ws);
  const patch = {
    tariff: num(b.tariff, 0, 1000, cur.tariff),
    currency: String(b.currency || cur.currency).trim().slice(0, 3) || cur.currency,
    vHigh: num(b.vHigh, 100, 500, cur.vHigh),
    vLow: num(b.vLow, 50, 400, cur.vLow),
    vMinValid: num(b.vMinValid, 0, 200, cur.vMinValid),
    overcurrent: num(b.overcurrent, 0.1, 30, cur.overcurrent),
    totalPower: num(b.totalPower, 1, 100000, cur.totalPower),
    loadPower: num(b.loadPower, 1, 100000, cur.loadPower),
    continuousMin: num(b.continuousMin, 1, 1440, cur.continuousMin),
    spikePct: num(b.spikePct, 10, 1000, cur.spikePct),
    spikeMinVA: num(b.spikeMinVA, 1, 10000, cur.spikeMinVA),
    holdSec: num(b.holdSec, 0, 600, cur.holdSec),
    manager: {
      enabled: b.m_enabled === 'on',
      priority1: num(b.m_priority1, 1, 3, cur.manager.priority1),
      priority2: num(b.m_priority2, 1, 3, cur.manager.priority2),
      shedDelaySec: num(b.m_shedDelaySec, 1, 600, cur.manager.shedDelaySec),
      autoRestore: b.m_autoRestore === 'on',
      restoreAfterSec: num(b.m_restoreAfterSec, 5, 3600, cur.manager.restoreAfterSec),
    },
  };
  if (patch.vLow >= patch.vHigh) return back(res, 'err', 'Undervoltage limit must be lower than the overvoltage limit.');
  await settings.save(req.ws, patch);
  runtime.pushLimits(req.ws);   // send the new buzzer limits to the Arduino right away
  back(res, 'ok', 'Settings saved.');
}));

module.exports = router;
module.exports.SECTIONS = SECTIONS;
module.exports.flat = flat;
