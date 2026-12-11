const router = require('express').Router();
const energyStore = require('../services/energyStore');
const settings = require('../services/settings');
const METRICS = require('../config/metrics');

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const RANGES = { today: 'Today (hourly)', '7d': 'Last 7 days', '30d': 'Last 30 days' };
const rangeOf = (q) => (RANGES[q] ? q : '7d');

router.get('/', wrap(async (req, res) => {
  const range = rangeOf(req.query.range);
  const data = await energyStore.series(req.ws, range);
  res.render('analytics', { metrics: METRICS, active: 'analytics', range, ranges: RANGES, data, cfg: settings.get(req.ws) });
}));

router.get('/download', wrap(async (req, res) => {
  const range = rangeOf(req.query.range);
  const data = await energyStore.series(req.ws, range);
  const cur = settings.get(req.ws);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="energy_${range}.csv"`);
  res.write(`Period,Load 1 (kWh),Load 2 (kWh),Total (kWh),Cost (${cur.currency})\n`);
  data.rows.forEach((r) => res.write(`${r.label},${r.e1.toFixed(6)},${r.e2.toFixed(6)},${r.total.toFixed(6)},${r.cost.toFixed(2)}\n`));
  res.write(`TOTAL,${data.totals.e1.toFixed(6)},${data.totals.e2.toFixed(6)},${data.totals.total.toFixed(6)},${data.totals.cost.toFixed(2)}\n`);
  res.end();
}));

module.exports = router;
