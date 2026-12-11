const router = require('express').Router();
const Event = require('../models/Event');
const METRICS = require('../config/metrics');
const mongoose = require('mongoose');

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

const TYPES = {
  overvoltage: 'Overvoltage', undervoltage: 'Undervoltage', overcurrent: 'Overcurrent', trip: 'Protection trip',
  excessive_power: 'Excessive power', continuous_consumption: 'Continuous consumption', power_spike: 'Power spike',
  device_offline: 'Arduino offline', load_shed: 'Load shed', load_restored: 'Load restored',
  remote_off: 'Remote OFF', remote_allow: 'Remote allow',
};
const SEVERITIES = ['critical', 'warning', 'info'];

function duration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

function filterFrom(q, ws) {
  const f = { ws };
  if (SEVERITIES.includes(q.severity)) f.severity = q.severity;
  if (TYPES[q.type]) f.type = q.type;
  if (q.status === 'active') f.resolvedAt = null;
  return f;
}

router.get('/', wrap(async (req, res) => {
  const filter = filterFrom(req.query, req.ws);
  const [rows, active, totals] = await Promise.all([
    Event.find(filter).sort({ startedAt: -1 }).limit(200).lean(),
    Event.find({ ws: req.ws, resolvedAt: null }).sort({ startedAt: -1 }).lean(),
    Event.aggregate([{ $match: { ws: new mongoose.Types.ObjectId(req.ws) } }, { $group: { _id: '$severity', n: { $sum: 1 } } }]),
  ]);
  const counts = Object.fromEntries(totals.map((t) => [t._id, t.n]));
  const view = rows.map((r) => ({
    ...r,
    statusText: r.resolvedAt ? (r.type.startsWith('remote_') || r.type.startsWith('load_') || r.type === 'power_spike' ? 'Logged' : `Resolved after ${duration(new Date(r.resolvedAt) - new Date(r.startedAt))}`) : 'ACTIVE',
  }));
  res.render('events', {
    metrics: METRICS, active: 'events', rows: view, activeEvents: active, TYPES, SEVERITIES,
    q: { severity: req.query.severity || '', type: req.query.type || '', status: req.query.status || '' }, counts,
  });
}));

router.get('/download', wrap(async (req, res) => {
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="events.csv"');
  res.write('Started,Severity,Type,Load,Message,Resolved\n');
  const cursor = Event.find(filterFrom(req.query, req.ws)).sort({ startedAt: -1 }).lean().cursor();
  for await (const e of cursor) {
    const msg = '"' + String(e.message).replace(/"/g, '""') + '"';
    res.write([new Date(e.startedAt).toISOString(), e.severity, e.type, e.load || 'system', msg, e.resolvedAt ? new Date(e.resolvedAt).toISOString() : 'ACTIVE'].join(',') + '\n');
  }
  res.end();
}));

module.exports = router;
