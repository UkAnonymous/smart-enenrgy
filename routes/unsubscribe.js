// Public routes: the "Stop these emails" link works without signing in.
const router = require('express').Router();
const Subscription = require('../models/Subscription');

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

router.get('/unsubscribe/:token', wrap(async (req, res) => {
  const sub = await Subscription.findOne({ token: req.params.token }).lean();
  if (!sub) return res.render('message', { title: 'Already stopped', text: 'This recipient is no longer receiving Smart Energy updates.', action: null, button: '' });
  res.render('message', {
    title: 'Stop Smart Energy updates?',
    text: `Stop sending readings to ${sub.target}?`,
    action: `/unsubscribe/${sub.token}`, button: 'Yes, stop sending',
  });
}));

router.post('/unsubscribe/:token', wrap(async (req, res) => {
  await Subscription.deleteOne({ token: req.params.token });
  res.render('message', { title: 'Stopped', text: 'You will not receive any more Smart Energy updates.', action: null, button: '' });
}));

module.exports = router;
