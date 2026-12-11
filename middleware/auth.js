// Blocks everything except login/signup for people who are not signed in.
// A stand-in (delegate) whose access is not approved (or has ended) is sent to the waiting page.
module.exports = function requireAuth(req, res, next) {
  const api = req.originalUrl.startsWith('/api');
  if (!(req.session && req.session.user)) {
    return api ? res.status(401).json({ error: 'Not signed in' }) : res.redirect('/login');
  }
  if (!req.ws) {
    return api ? res.status(403).json({ error: 'Waiting for admin approval' }) : res.redirect('/pending');
  }
  next();
};
