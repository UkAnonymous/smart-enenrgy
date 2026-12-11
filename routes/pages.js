const router = require('express').Router();
const METRICS = require('../config/metrics');
const FIELDS = require('../config/fields');
const Reading = require('../models/Reading');
const ControlLog = require('../models/ControlLog');
const Event = require('../models/Event');
const energyStore = require('../services/energyStore');
const settings = require('../services/settings');
const runtime = require('../services/runtime');

const badge = (v) => (v === 'ON' || v === 'NORMAL' ? 'on' : v === 'OFF' ? 'off' : v === 'REMOTE_OFF' ? 'remote' : 'alarm');
const common = { metrics: METRICS, fields: FIELDS, badge };

router.get('/', (req, res) => res.redirect('/dashboard'));

Object.keys(METRICS).forEach((key) => {
  router.get('/' + key, async (req, res, next) => {
    try {
      const isLoad = METRICS[key].type === 'status';
      const logs = isLoad && res.locals.controlLoads.length ? await ControlLog.find({ ws: req.ws }).sort({ createdAt: -1 }).limit(8).lean() : [];
      const summary = key === 'energy' ? await energyStore.summary(req.ws) : null;
      res.render(isLoad ? 'load' : 'metric', { ...common, key, metric: METRICS[key], latest: runtime.getLatest(req.ws), active: key, logs, summary, cfg: settings.get(req.ws) });
    } catch (e) { next(e); }
  });
});

router.get('/dashboard', async (req, res, next) => {
  try {
    const [summary, alerts] = await Promise.all([
      energyStore.summary(req.ws),
      Event.find({ ws: req.ws, resolvedAt: null }).sort({ startedAt: -1 }).limit(10).lean(),
    ]);
    res.render('dashboard', { ...common, latest: runtime.getLatest(req.ws), active: 'dashboard', summary, alerts, cfg: settings.get(req.ws) });
  } catch (e) { next(e); }
});

router.get('/history', async (req, res, next) => {
  try {
  const limit = Math.min(Number(req.query.limit) || 100, 1000);
  const filter = { ws: req.ws };
  const [rows, total] = await Promise.all([
    Reading.find(filter).sort({ createdAt: -1 }).limit(limit).lean(),
    Reading.countDocuments(filter),
  ]);
  const first = await Reading.findOne(filter).sort({ createdAt: 1 }).select('createdAt').lean();
  res.render('history', { ...common, rows, total, limit, since: first ? first.createdAt : null, active: 'history' });
  } catch (e) { next(e); }
});

router.get('/history/download', async (req, res) => {
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="energy_history.csv"');
  res.write('Time,' + FIELDS.map((f) => f.label).join(',') + '\n');
  const cursor = Reading.find({ ws: req.ws }).sort({ createdAt: -1 }).lean().cursor();
  for await (const r of cursor) {
    res.write(r.createdAt.toISOString() + ',' + FIELDS.map((f) => r[f.key]).join(',') + '\n');
  }
  res.end();
});

module.exports = router;
