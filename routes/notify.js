const router = require('express').Router();
const crypto = require('crypto');
const Subscription = require('../models/Subscription');
const notifier = require('../services/notifier');
const METRICS = require('../config/metrics');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_PER_USER = 5;
const NAMES = { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' };
const INTERVALS = [5, 15, 30, 60, 180, 360, 1440].map((v) => ({ value: v, label: notifier.intervalLabel(v) }));

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const back = (res, kind, msg) => res.redirect('/notifications?' + kind + '=' + encodeURIComponent(msg));

router.get('/', wrap(async (req, res) => {
  const subs = await Subscription.find({ ws: req.ws, user: req.session.user.id }).sort({ createdAt: -1 }).lean();
  res.render('notifications', {
    metrics: METRICS, active: 'notifications', subs, names: NAMES,
    avail: notifier.available(), intervals: INTERVALS, label: notifier.intervalLabel,
    maxPer: MAX_PER_USER, waFrom: process.env.TWILIO_WHATSAPP_FROM || '',
    ok: String(req.query.ok || ''), err: String(req.query.err || ''),
  });
}));

router.post('/', wrap(async (req, res) => {
  const userId = req.session.user.id;
  const channel = req.body.channel;
  const intervalMin = Number(req.body.interval);
  const alerts = req.body.alerts === 'on';
  let target = (req.body.target || '').trim();

  if (!NAMES[channel]) return back(res, 'err', 'Choose Email, SMS or WhatsApp.');
  if (!INTERVALS.some((i) => i.value === intervalMin)) return back(res, 'err', 'Choose how often to send reports.');

  if (channel === 'email') {
    target = target.toLowerCase();
    if (!EMAIL_RE.test(target)) return back(res, 'err', 'Enter a valid email address.');
  } else {
    target = notifier.normalizePhone(target);
    if (!target) return back(res, 'err', 'Enter a valid phone number with country code, e.g. +919876543210.');
  }

  if (!notifier.available()[channel]) {
    return back(res, 'err', `${NAMES[channel]} is not set up on the server yet. Add the credentials to .env (see README).`);
  }
  if ((await Subscription.countDocuments({ ws: req.ws, user: userId })) >= MAX_PER_USER) {
    return back(res, 'err', `You can connect up to ${MAX_PER_USER} recipients. Remove one first.`);
  }
  if (await Subscription.findOne({ ws: req.ws, user: userId, channel, target })) {
    return back(res, 'err', `${target} is already connected.`);
  }

  const sub = await Subscription.create({
    ws: req.ws, user: userId, channel, target, intervalMin, alerts,
    token: crypto.randomBytes(16).toString('hex'),
  });

  try {
    await notifier.sendWelcome(sub);          // instant feedback: if this fails the details are wrong
  } catch (e) {
    await sub.deleteOne();
    return back(res, 'err', `Could not send to ${target}: ${notifier.errText(e)}`);
  }
  back(res, 'ok', `Connected ${target}. A confirmation message was just sent.`);
}));

router.post('/:id/send', wrap(async (req, res) => {
  const sub = await Subscription.findOne({ _id: req.params.id, ws: req.ws, user: req.session.user.id });
  if (!sub) return back(res, 'err', 'Recipient not found.');
  const ok = await notifier.runDigest(sub);
  back(res, ok ? 'ok' : 'err', ok ? `Report sent to ${sub.target}.` : `Sending failed: ${sub.lastError}`);
}));

router.post('/:id/delete', wrap(async (req, res) => {
  const sub = await Subscription.findOneAndDelete({ _id: req.params.id, ws: req.ws, user: req.session.user.id });
  back(res, sub ? 'ok' : 'err', sub ? `${sub.target} removed. No more messages will be sent to it.` : 'Recipient not found.');
}));

module.exports = router;
