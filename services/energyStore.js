const EnergyBucket = require('../models/EnergyBucket');
const settings = require('./settings');

const TZ = process.env.TIMEZONE || 'Asia/Kolkata';

// date parts in the configured time zone
function parts(date = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  });
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return { day: `${o.year}-${o.month}-${o.day}`, month: `${o.year}-${o.month}`, hour: o.hour };
}

const lastBy = new Map();   // workspace -> energy counters at the previous stored reading

// energy counters on the Arduino restart at 0 when it resets: a smaller value means "restarted"
const delta = (cur, prev) => (cur >= prev ? cur - prev : cur);

function upsert(ws, kind, key, d1, d2) {
  return EnergyBucket.updateOne({ ws, kind, key }, { $inc: { e1: d1, e2: d2 } }, { upsert: true });
}

async function add(ws, values) {
  ws = String(ws);
  const last = lastBy.get(ws);
  const cur = { e1: Number(values.energy1), e2: Number(values.energy2) };
  if (!Number.isFinite(cur.e1) || !Number.isFinite(cur.e2)) return;
  if (last) {
    const d1 = delta(cur.e1, last.e1);
    const d2 = delta(cur.e2, last.e2);
    if (d1 > 0 || d2 > 0) {
      const p = parts();
      await Promise.all([upsert(ws, 'day', p.day, d1, d2), upsert(ws, 'hour', `${p.day} ${p.hour}`, d1, d2)]);
    }
  }
  lastBy.set(ws, cur);
}

const withCost = (e1, e2, rate) => ({ e1, e2, total: e1 + e2, cost: (e1 + e2) * rate });
const sum = (rows) => rows.reduce((a, r) => ({ e1: a.e1 + (r.e1 || 0), e2: a.e2 + (r.e2 || 0) }), { e1: 0, e2: 0 });

const cachedBy = new Map();   // workspace -> { at, value }
async function summary(ws) {
  ws = String(ws);
  const hit = cachedBy.get(ws);
  if (hit && Date.now() - hit.at < 5000) return hit.value;
  const p = parts();
  const [today, monthRows] = await Promise.all([
    EnergyBucket.findOne({ ws, kind: 'day', key: p.day }).lean(),
    EnergyBucket.find({ ws, kind: 'day', key: { $gte: p.month + '-01', $lte: p.month + '-31' } }).lean(),
  ]);
  const rate = settings.get(ws).tariff;
  const t = sum(today ? [today] : []);
  const m = sum(monthRows);
  const value = { today: withCost(t.e1, t.e2, rate), month: withCost(m.e1, m.e2, rate) };
  cachedBy.set(ws, { at: Date.now(), value });
  return value;
}

// range: 'today' (hourly) | '7d' | '30d' (daily)
async function series(ws, range) {
  const rate = settings.get(ws).tariff;
  let kind, keys, labels;
  if (range === 'today') {
    const day = parts().day;
    kind = 'hour';
    keys = Array.from({ length: 24 }, (_, h) => `${day} ${String(h).padStart(2, '0')}`);
    labels = keys.map((k) => k.slice(-2) + ':00');
  } else {
    const n = range === '30d' ? 30 : 7;
    kind = 'day';
    keys = [];
    for (let i = n - 1; i >= 0; i--) keys.push(parts(new Date(Date.now() - i * 86400000)).day);
    labels = keys.slice();
  }
  const docs = await EnergyBucket.find({ ws, kind, key: { $in: keys } }).lean();
  const byKey = Object.fromEntries(docs.map((d) => [d.key, d]));
  const rows = keys.map((k, i) => {
    const d = byKey[k] || {};
    return { label: labels[i], ...withCost(d.e1 || 0, d.e2 || 0, rate) };
  });
  const tot = sum(rows);
  return { range, labels, e1: rows.map((r) => r.e1), e2: rows.map((r) => r.e2), rows, totals: withCost(tot.e1, tot.e2, rate) };
}

module.exports = { add, summary, series, parts, delta };
