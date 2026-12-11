// Works out WHO is asking and WHICH workspace (data set) they may see.
//   admin    -> own workspace, full control, manages stand-ins on the Users page
//   user     -> own workspace (own data, own settings), full control of it
//   delegate -> the workspace of the admin who approved them, only while the approval is valid;
//               view-only unless the admin ticked loads for them; no Settings / Users / Notifications
const AccessRequest = require('../models/AccessRequest');
const runtime = require('../services/runtime');

const NONE = { ws: null, owner: false, manageUsers: false, controlLoads: [], label: '' };

const cache = new Map();   // delegate user id -> { at, value }
const clearPermCache = () => cache.clear();

async function resolveDelegate(userId) {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < 10000) return hit.value;
  const now = new Date();
  const grant = await AccessRequest.findOne({
    user: userId, status: 'approved', $or: [{ accessUntil: null }, { accessUntil: { $gt: now } }],
  }).sort({ decidedAt: -1 }).populate('admin', 'name').lean();
  const value = grant && grant.admin
    ? {
        ws: String(grant.admin._id), owner: false, manageUsers: false,
        controlLoads: (grant.controlLoads || []).filter((n) => n === 1 || n === 2),
        label: `${grant.admin.name}'s system`,
      }
    : NONE;
  cache.set(userId, { at: Date.now(), value });
  return value;
}

async function resolve(su) {
  if (!su) return NONE;
  if (su.role === 'admin') return { ws: su.id, owner: true, manageUsers: true, controlLoads: [1, 2], label: '' };
  if (su.role === 'user') return { ws: su.id, owner: true, manageUsers: false, controlLoads: [1, 2], label: '' };
  if (su.role === 'delegate') return resolveDelegate(su.id);
  return NONE;
}

// runs on every request: sets req.ws and the flags the EJS views use
async function attachAdmin(req, res, next) {
  try {
    const su = req.session && req.session.user;
    const r = await resolve(su);
    req.ws = r.ws;
    req.access = r;
    res.locals.role = su ? su.role : null;
    res.locals.isAdmin = r.owner;               // may open Settings / Notifications (owner of this workspace)
    res.locals.canManageUsers = r.manageUsers;  // admins only: Users page
    res.locals.controlLoads = r.controlLoads;
    res.locals.workspaceLabel = r.label;
    if (r.ws) await runtime.ensure(r.ws);       // loads settings, wakes this workspace's live feed
  } catch (e) {
    return next(e);
  }
  next();
}

// normal pages: only the owner of the workspace (admin or user), never a stand-in
function requireAdminPage(req, res, next) {
  return req.access && req.access.owner ? next() : res.redirect('/dashboard');
}
// only real admins (Users page: approve / remove stand-ins)
function requireRealAdminPage(req, res, next) {
  return req.access && req.access.manageUsers ? next() : res.redirect('/dashboard');
}

module.exports = { attachAdmin, requireAdminPage, requireRealAdminPage, clearPermCache };
