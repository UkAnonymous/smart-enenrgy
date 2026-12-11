const router = require('express').Router();
const Reading = require('../models/Reading');
const Event = require('../models/Event');
const energyStore = require('../services/energyStore');
const settings = require('../services/settings');
const runtime = require('../services/runtime');

router.get('/latest', (req, res) => {
  const latest = runtime.getLatest(req.ws);
  if (!latest) return res.status(503).json({ error: 'No data yet', serial: runtime.serialStatus(req.ws) });
  res.json({ ...latest, serial: runtime.serialStatus(req.ws) });
});

router.get('/status', (req, res) => res.json(runtime.serialStatus(req.ws)));

// history of the signed-in account's own workspace
router.get('/history', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 1000);
  const rows = await Reading.find({ ws: req.ws }).sort({ createdAt: -1 }).limit(limit).lean();
  res.json(rows);
});

// energy + cost summary and active alerts (polled by the pages)
router.get('/summary', async (req, res, next) => {
  try {
    const [energy, alerts] = await Promise.all([
      energyStore.summary(req.ws),
      Event.find({ ws: req.ws, resolvedAt: null }).sort({ startedAt: -1 }).limit(10).lean(),
    ]);
    const s = settings.get(req.ws);
    res.json({
      energy,
      tariff: { rate: s.tariff, currency: s.currency },
      manager: s.manager.enabled,
      alerts: alerts.map((a) => ({ id: a._id, type: a.type, severity: a.severity, load: a.load, message: a.message, startedAt: a.startedAt })),
    });
  } catch (e) { next(e); }
});

module.exports = router;
