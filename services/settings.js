const Setting = require('../models/Setting');

const DEFAULTS = {
  // electricity cost
  tariff: 8,              // price per kWh
  currency: '₹',
  // voltage limits (V). Readings below vMinValid are treated as "sensor/mains not read" and ignored
  vHigh: 253,
  vLow: 207,
  vMinValid: 50,
  // thresholds
  overcurrent: 1.8,       // A per load (the Arduino itself trips at 2 A)
  totalPower: 400,        // VA, all loads together = "excessive power"
  loadPower: 250,         // VA per load
  continuousMin: 30,      // minutes above loadPower = "excessive continuous consumption"
  spikePct: 100,          // % jump over the recent average
  spikeMinVA: 50,         // and at least this many VA
  holdSec: 5,             // a condition must last this long before an alert is raised
  // priority-based load management
  manager: {
    enabled: false,
    priority1: 1,         // 1 = High (switched off last), 2 = Medium, 3 = Low (switched off first)
    priority2: 3,
    shedDelaySec: 10,     // overload must last this long before a load is switched off
    autoRestore: true,
    restoreAfterSec: 60,  // power must stay low this long before a load is released again
  },
};

const clone = (o) => JSON.parse(JSON.stringify(o));
const merge = (base, patch) => ({ ...base, ...(patch || {}), manager: { ...base.manager, ...((patch && patch.manager) || {}) } });

// every workspace (admin / user account) has its own settings
const caches = new Map();   // workspace id -> settings

async function load(ws) {
  try {
    const doc = await Setting.findOne({ ws, key: 'main' }).lean();
    caches.set(String(ws), merge(clone(DEFAULTS), doc && doc.value ? doc.value : {}));
  } catch (e) { console.error('Could not load settings, using defaults:', e.message); }
}

async function ensure(ws) {
  if (ws && !caches.has(String(ws))) await load(ws);
}

async function save(ws, patch) {
  const next = merge(get(ws), patch);
  caches.set(String(ws), next);
  await Setting.findOneAndUpdate({ ws, key: 'main' }, { ws, key: 'main', value: next }, { upsert: true });
  return next;
}

const get = (ws) => caches.get(String(ws)) || DEFAULTS;

module.exports = { load, ensure, save, get, DEFAULTS, merge };
