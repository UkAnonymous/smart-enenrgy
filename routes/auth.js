const router = require('express').Router();
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const User = require('../models/User');
const AccessRequest = require('../models/AccessRequest');
const runtime = require('../services/runtime');
const access = require('../services/access');
const mailer = require('../services/mailer');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGIN_ROLES = ['admin', 'user'];                // sign in as: admin | user (normal users and stand-ins)
const SIGNUP_ROLES = ['admin', 'user', 'delegate'];   // sign up as: admin | user | "stand-in for an admin"

// very small brute-force guard: 8 failed sign-ins per IP+email per 15 minutes
const fails = new Map();
const failKey = (req, email) => req.ip + '|' + email;
function blocked(key) {
  const f = fails.get(key);
  if (!f) return false;
  if (Date.now() > f.until) { fails.delete(key); return false; }
  return f.count >= 8;
}
function addFail(key) {
  const f = fails.get(key) || { count: 0, until: 0 };
  f.count += 1;
  f.until = Date.now() + 15 * 60 * 1000;
  fails.set(key, f);
}

const show = (res, mode, role, error, form = {}) =>
  res.status(error ? 400 : 200).render('auth', { mode, role, error, form });

// session: who this is. The workspace (whose data they see) is worked out on every request.
function startSession(req, account, role) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.user = {
        id: String(account._id),
        role,                                   // 'admin' | 'user' | 'delegate'
        name: account.name,
        email: account.email,
      };
      req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });
}

const roleOf = (account, isAdminDoc) => (isAdminDoc ? 'admin' : account.kind === 'delegate' ? 'delegate' : 'user');
const guestOnly = (req, res, next) => (req.session.user ? res.redirect('/dashboard') : next());
const emailTaken = async (email) => !!((await Admin.exists({ email })) || (await User.exists({ email })));
const pick = (q, list, def) => (list.includes(String(q || '')) ? String(q) : def);

router.get('/login', guestOnly, (req, res) => show(res, 'login', pick(req.query.role, LOGIN_ROLES, 'admin'), null));
router.get('/signup', guestOnly, (req, res) => show(res, 'signup', pick(req.query.role, SIGNUP_ROLES, 'admin'), null));

/* ---------------- sign up ---------------- */
router.post('/signup', async (req, res) => {
  const role = pick(req.body.role, SIGNUP_ROLES, 'user');
  const name = (req.body.name || '').trim();
  const email = (req.body.email || '').trim().toLowerCase();
  const adminEmail = (req.body.adminEmail || '').trim().toLowerCase();
  const password = req.body.password || '';
  const confirm = req.body.confirm || '';
  const form = { name, email, adminEmail };
  const fail = (msg) => show(res, 'signup', role, msg, form);

  if (name.length < 2) return fail('Please enter your name.');
  if (!EMAIL_RE.test(email)) return fail('Please enter a valid email address.');
  if (password.length < 6) return fail('Password must be at least 6 characters.');
  if (password !== confirm) return fail('Passwords do not match.');

  try {
    if (await emailTaken(email)) return fail('This email is already registered. Please sign in instead.');
    const passwordHash = await bcrypt.hash(password, 10);

    if (role === 'admin') {
      const admin = await Admin.create({ name, email, passwordHash });
      await runtime.refreshDevice();               // may make this admin the owner of the physical Arduino
      await startSession(req, admin, 'admin');
      return res.redirect('/dashboard');
    }

    if (role === 'user') {
      const user = await User.create({ name, email, passwordHash, kind: 'normal' });
      await startSession(req, user, 'user');
      return res.redirect('/dashboard');
    }

    // role === 'delegate': ask an admin for access
    if (!EMAIL_RE.test(adminEmail)) return fail("Please enter the admin's email address.");
    if (adminEmail === email) return fail('Use your own email above and the admin\'s email in the last box.');
    const admin = await Admin.findOne({ email: adminEmail });
    if (!admin) return fail('No admin account was found with that email.');
    if (!mailer.available()) return fail('E-mail is not set up on the server, so the admin cannot be asked. Ask the admin to add SMTP settings to .env.');

    const user = await User.create({ name, email, passwordHash, kind: 'delegate' });
    const request = await AccessRequest.create({ user: user._id, admin: admin._id });
    try {
      await access.sendRequestEmail(request, user, admin);
    } catch (e) {
      await AccessRequest.deleteOne({ _id: request._id });
      await User.deleteOne({ _id: user._id });
      console.error('Access request e-mail failed:', e.message);
      return fail('Could not e-mail the admin: ' + String(e.message).slice(0, 120));
    }
    await startSession(req, user, 'delegate');
    res.redirect('/pending');
  } catch (e) {
    if (e.code === 11000) return fail('This email is already registered. Please sign in instead.');
    console.error('Signup error:', e);
    fail('Something went wrong. Please try again.');
  }
});

/* ---------------- sign in ---------------- */
router.post('/login', async (req, res) => {
  const role = pick(req.body.role, LOGIN_ROLES, 'admin');
  const email = (req.body.email || '').trim().toLowerCase();
  const password = req.body.password || '';
  const form = { email };
  const key = failKey(req, email);

  if (blocked(key)) return show(res, 'login', role, 'Too many failed attempts. Try again in 15 minutes.', form);

  try {
    const Model = role === 'admin' ? Admin : User;
    const Other = role === 'admin' ? User : Admin;
    const account = await Model.findOne({ email });
    const ok = account && (await bcrypt.compare(password, account.passwordHash));
    if (!ok) {
      // right password but chosen on the wrong tab? say so (only after the password was verified)
      const other = await Other.findOne({ email });
      if (other && (await bcrypt.compare(password, other.passwordHash))) {
        return show(res, 'login', role, `This email is registered as ${role === 'admin' ? 'a user' : 'an admin'}. Choose "${role === 'admin' ? 'User' : 'Admin'}" above.`, form);
      }
      addFail(key);
      return show(res, 'login', role, 'Invalid email or password.', form);
    }
    fails.delete(key);
    await startSession(req, account, roleOf(account, role === 'admin'));
    res.redirect('/dashboard');   // delegates without approval are sent on to /pending by requireAuth
  } catch (e) {
    console.error('Login error:', e);
    show(res, 'login', role, 'Something went wrong. Please try again.', form);
  }
});

/* ---------------- stand-in waiting page ---------------- */
const onlyDelegate = (req, res, next) => {
  const u = req.session.user;
  if (!u) return res.redirect('/login');
  if (u.role !== 'delegate') return res.redirect('/dashboard');
  if (req.ws) return res.redirect('/dashboard');   // approved: go in
  next();
};

async function pendingView(req, res, extra = {}) {
  const u = req.session.user;
  const last = await AccessRequest.findOne({ user: u.id }).sort({ createdAt: -1 }).populate('admin', 'name email').lean();
  let state = 'none';
  if (last) {
    if (last.status === 'approved') state = 'ended';          // approved but not active any more = time ran out
    else state = last.status;                                 // pending | denied | revoked
  }
  const canResend = last && last.status === 'pending' &&
    (!last.lastSentAt || Date.now() - new Date(last.lastSentAt).getTime() >= access.RESEND_GAP_MS);
  res.render('pending', { state, last, canResend, adminEmail: last && last.admin ? last.admin.email : '', ok: '', err: '', ...extra });
}

router.get('/pending', onlyDelegate, (req, res, next) => pendingView(req, res).catch(next));

// send the same request again (new e-mail to the same admin)
router.post('/pending/resend', onlyDelegate, async (req, res, next) => {
  try {
    const u = req.session.user;
    const last = await AccessRequest.findOne({ user: u.id, status: 'pending' }).sort({ createdAt: -1 });
    if (!last) return res.redirect('/pending');
    const [user, admin] = await Promise.all([User.findById(u.id), Admin.findById(last.admin)]);
    try { await access.sendRequestEmail(last, user, admin); }
    catch (e) { return pendingView(req, res, { err: e.message }); }
    pendingView(req, res, { ok: 'The request was e-mailed to the admin again.' }).catch(next);
  } catch (e) { next(e); }
});

// ask the same or another admin after a denial / ended access
router.post('/pending/request', onlyDelegate, async (req, res, next) => {
  try {
    const u = req.session.user;
    const adminEmail = (req.body.adminEmail || '').trim().toLowerCase();
    const admin = EMAIL_RE.test(adminEmail) ? await Admin.findOne({ email: adminEmail }) : null;
    if (!admin) return pendingView(req, res, { err: 'No admin account was found with that email.' });
    if ((await AccessRequest.countDocuments({ user: u.id })) >= 10) return pendingView(req, res, { err: 'Too many requests from this account.' });
    if (!mailer.available()) return pendingView(req, res, { err: 'E-mail is not set up on the server.' });
    await AccessRequest.updateMany({ user: u.id, status: 'pending' }, { status: 'revoked', $unset: { tokenHash: 1, tokenExpires: 1 } });
    const user = await User.findById(u.id);
    const request = await AccessRequest.create({ user: u.id, admin: admin._id });
    try { await access.sendRequestEmail(request, user, admin); }
    catch (e) { await AccessRequest.deleteOne({ _id: request._id }); return pendingView(req, res, { err: 'Could not e-mail the admin: ' + String(e.message).slice(0, 120) }); }
    res.redirect('/pending');
  } catch (e) { next(e); }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/login');
  });
});

module.exports = router;
