// Admin only: who may look at MY system while I am away (stand-ins) and what they may do.
const router = require('express').Router();
const AccessRequest = require('../models/AccessRequest');
const METRICS = require('../config/metrics');
const access = require('../services/access');
const { clearPermCache } = require('../middleware/admin');

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const back = (res, kind, msg) => res.redirect('/users?' + kind + '=' + encodeURIComponent(msg));

router.get('/', wrap(async (req, res) => {
  const rows = await AccessRequest.find({ admin: req.ws }).sort({ createdAt: -1 }).limit(100)
    .populate('user', 'name email createdAt').lean();
  const now = new Date();
  const view = rows.filter((r) => r.user).map((r) => ({
    ...r,
    state: r.status === 'approved' && r.accessUntil && r.accessUntil <= now ? 'expired' : r.status,
  }));
  res.render('users', {
    metrics: METRICS, active: 'users', durations: access.DURATIONS,
    pending: view.filter((r) => r.state === 'pending'),
    granted: view.filter((r) => r.state === 'approved'),
    history: view.filter((r) => ['denied', 'revoked', 'expired'].includes(r.state)).slice(0, 15),
    ok: String(req.query.ok || ''), err: String(req.query.err || ''),
  });
}));

// every action first checks that the request is addressed to THIS admin
const mine = (req) => AccessRequest.findOne({ _id: req.params.id, admin: req.ws }).populate('user', 'name email').populate('admin', 'name email');
const loadsFrom = (b) => [b.l1 === 'on' ? 1 : null, b.l2 === 'on' ? 2 : null].filter(Boolean);

router.post('/:id/approve', wrap(async (req, res) => {
  const r = await mine(req);
  if (!r || !r.user) return back(res, 'err', 'Request not found.');
  const hours = access.DURATIONS.some((d) => d.hours === Number(req.body.hours)) ? Number(req.body.hours) : 24;
  const done = await access.decide(r, 'approve', hours, loadsFrom(req.body));
  back(res, done ? 'ok' : 'err', done ? `${r.user.name} can now open your dashboard.` : 'This request was already answered.');
}));

router.post('/:id/deny', wrap(async (req, res) => {
  const r = await mine(req);
  if (!r || !r.user) return back(res, 'err', 'Request not found.');
  const done = await access.decide(r, 'deny', 0);
  back(res, done ? 'ok' : 'err', done ? `${r.user.name} was denied.` : 'This request was already answered.');
}));

router.post('/:id/loads', wrap(async (req, res) => {
  const r = await mine(req);
  if (!r || r.status !== 'approved') return back(res, 'err', 'Request not found.');
  r.controlLoads = loadsFrom(req.body);
  await r.save();
  clearPermCache();
  back(res, 'ok', `Permissions saved for ${r.user.name}.`);
}));

router.post('/:id/revoke', wrap(async (req, res) => {
  const r = await mine(req);
  if (!r || r.status !== 'approved') return back(res, 'err', 'Request not found.');
  await access.revoke(r);
  back(res, 'ok', `${r.user.name} can no longer open your dashboard.`);
}));

module.exports = router;
