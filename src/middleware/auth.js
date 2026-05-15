const db = require('../database');

function apiAuth(req, res, next) {
  const token = req.cookies?.admin_token;
  if (!token) return res.status(401).json({ error: 'Não autorizado' });
  const session = db.prepare(`SELECT * FROM sessions WHERE token = ? AND expires_at > datetime('now')`).get(token);
  if (!session) { res.clearCookie('admin_token'); return res.status(401).json({ error: 'Sessão expirada' }); }
  next();
}

function pageAuth(req, res, next) {
  const token = req.cookies?.admin_token;
  if (!token) return res.redirect('/admin/login');
  const session = db.prepare(`SELECT * FROM sessions WHERE token = ? AND expires_at > datetime('now')`).get(token);
  if (!session) { res.clearCookie('admin_token'); return res.redirect('/admin/login'); }
  next();
}

module.exports = { apiAuth, pageAuth };
