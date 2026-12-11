// Public routes opened from the e-mail sent to the admin. The long random token in the link is the proof.
// Opening the link changes nothing: the decision needs a click on a button (POST), so mail scanners
// that "visit" links cannot approve anything by accident.
const router = require('express').Router();
const access = require('../services/access');

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const msg = (res, title, text) => res.render('message', { title, text, action: null, button: '' });

router.get('/access/:token', wrap(async (req, res) => {
  const r = await access.findByToken(req.params.token);
  if (!r) return msg(res, 'Link not valid', 'This request was already answered, or the link has expired (links work for ' + access.LINK_HOURS + ' hours).');
  res.render('access', { r, choice: req.query.c === 'deny' ? 'deny' : 'approve', durations: access.DURATIONS, token: req.params.token });
}));

router.post('/access/:token', wrap(async (req, res) => {
  const r = await access.findByToken(req.params.token);
  if (!r) return msg(res, 'Link not valid', 'This request was already answered, or the link has expired.');
  const approve = req.body.decision === 'approve';
  const hours = access.DURATIONS.some((d) => d.hours === Number(req.body.hours)) ? Number(req.body.hours) : 24;
  const loads = [];
  if (req.body.l1 === 'on') loads.push(1);
  if (req.body.l2 === 'on') loads.push(2);
  await access.decide(r, approve ? 'approve' : 'deny', hours, loads);
  msg(res, approve ? 'Access approved' : 'Access denied',
    approve ? `${r.user.name} can now open your dashboard. You can remove the access any time on the Users page.` : `${r.user.name} will not get access.`);
}));

module.exports = router;
