// "Admin is out of town" flow: a delegate asks for access, the admin approves or denies by e-mail.
const crypto = require('crypto');
const AccessRequest = require('../models/AccessRequest');
const mailer = require('./mailer');

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const LINK_HOURS = 24;                 // how long the buttons in the e-mail keep working
const RESEND_GAP_MS = 2 * 60 * 1000;   // minimum time between two e-mails for the same request
const MAX_SENDS = 5;

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DURATIONS = [
  { hours: 24, label: '24 hours' },
  { hours: 168, label: '7 days' },
  { hours: 720, label: '30 days' },
  { hours: 0, label: 'Until I remove it' },
];

// creates a fresh one-time token, stores only its hash, and e-mails the admin Approve / Deny buttons
async function sendRequestEmail(request, user, admin) {
  if (request.sentCount >= MAX_SENDS) throw Object.assign(new Error('Too many e-mails for this request.'), { code: 'LIMIT' });
  if (request.lastSentAt && Date.now() - request.lastSentAt.getTime() < RESEND_GAP_MS) {
    throw Object.assign(new Error('Please wait two minutes before sending the request again.'), { code: 'WAIT' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  const link = `${BASE_URL}/access/${token}`;
  const prevSent = { tokenHash: request.tokenHash, tokenExpires: request.tokenExpires, lastSentAt: request.lastSentAt, sentCount: request.sentCount };
  request.tokenHash = sha(token);
  request.tokenExpires = new Date(Date.now() + LINK_HOURS * 3600 * 1000);
  request.lastSentAt = new Date();
  request.sentCount += 1;
  await request.save();

  const btn = (bg, href, label) => `<a href="${href}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:${bg};color:#fff;text-decoration:none;font-weight:600;margin-right:10px">${label}</a>`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#1b2333">
  <h2 style="margin:0 0 8px">&#9889; Smart Energy &middot; access request</h2>
  <p><b>${esc(user.name)}</b> (${esc(user.email)}) signed up on your Smart Energy website and asks to <b>see your admin dashboard</b>: your live data, history, alerts and energy usage.</p>
  <p style="margin:22px 0">${btn('#16a34a', link + '?c=approve', 'Approve&hellip;')}${btn('#dc2626', link + '?c=deny', 'Deny')}</p>
  <p style="color:#555;font-size:14px">You choose how long the access lasts and which loads (if any) this person may switch off. You can remove it again at any time on the <b>Users</b> page.</p>
  <p style="color:#555;font-size:14px"><b>Don&rsquo;t know this person? Press Deny or ignore this e-mail.</b> Nothing is shared unless you approve. The buttons stop working after ${LINK_HOURS} hours.</p></div>`;
  const text = `${user.name} (${user.email}) asks to see your Smart Energy admin dashboard.\n\nReview and decide: ${link}\n\nIf you do not know this person, ignore this e-mail. Nothing is shared unless you approve. The link works for ${LINK_HOURS} hours.`;
  try {
    await mailer.send({ to: admin.email, subject: `Approve access? ${user.name} wants to view your Smart Energy dashboard`, text, html });
  } catch (e) {
    Object.assign(request, prevSent);   // the e-mail never left: do not count it
    await request.save().catch(() => {});
    throw e;
  }
}

async function findByToken(token) {
  if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
  return AccessRequest.findOne({ tokenHash: sha(token), status: 'pending', tokenExpires: { $gt: new Date() } })
    .populate('user', 'name email').populate('admin', 'name email');
}

async function tellRequester(request, user, admin, approved) {
  if (!mailer.available() || !user) return;
  const until = request.accessUntil ? `until ${request.accessUntil.toLocaleString()}` : 'until the admin removes it';
  const text = approved
    ? `${admin.name} approved your request. You can now sign in at ${BASE_URL}/login and open the admin dashboard (access ${until}).`
    : `${admin.name} did not approve your request to view the Smart Energy dashboard.`;
  try { await mailer.send({ to: user.email, subject: approved ? 'Smart Energy: access approved' : 'Smart Energy: access not approved', text }); }
  catch (e) { /* best effort */ }
}

// approve or deny a pending request (request must be pending: callers check that the admin is the right one)
async function decide(request, action, hours, controlLoads = []) {
  if (request.status !== 'pending') return false;
  if (action === 'approve') {
    request.status = 'approved';
    request.accessUntil = hours > 0 ? new Date(Date.now() + hours * 3600 * 1000) : undefined;
    request.controlLoads = controlLoads.filter((n) => n === 1 || n === 2);
  } else {
    request.status = 'denied';
  }
  request.decidedAt = new Date();
  request.tokenHash = undefined;
  request.tokenExpires = undefined;
  await request.save();
  require('../middleware/admin').clearPermCache();
  tellRequester(request, request.user, request.admin, action === 'approve');
  return true;
}

async function revoke(request) {
  request.status = 'revoked';
  request.decidedAt = new Date();
  await request.save();
  require('../middleware/admin').clearPermCache();
}

const isActive = (r) => r && r.status === 'approved' && (!r.accessUntil || r.accessUntil > new Date());

module.exports = { sendRequestEmail, findByToken, decide, revoke, isActive, DURATIONS, LINK_HOURS, RESEND_GAP_MS };
