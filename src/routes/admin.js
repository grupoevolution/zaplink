const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const db = require('../database');
const { apiAuth, pageAuth } = require('../middleware/auth');

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const d = path.join(__dirname, '../../uploads');
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
    cb(null, d);
  },
  filename: (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname)}`)
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (req, file, cb) => cb(null, ['image/jpeg','image/png','image/webp','image/gif'].includes(file.mimetype)) });

// ── Pages ──────────────────────────────────────────────
router.get('/login', (req, res) => res.sendFile(path.join(__dirname, '../../public/login.html')));
router.get('/', pageAuth, (req, res) => res.sendFile(path.join(__dirname, '../../public/admin.html')));

// ── Auth ───────────────────────────────────────────────
router.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (username !== (process.env.ADMIN_USER || 'admin') || password !== (process.env.ADMIN_PASS || 'admin123'))
    return res.status(401).json({ error: 'Credenciais inválidas' });
  db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
  const token = uuidv4();
  const exp = new Date(Date.now() + 24*60*60*1000).toISOString().replace('T',' ').slice(0,19);
  db.prepare('INSERT INTO sessions (token, expires_at) VALUES (?, ?)').run(token, exp);
  res.cookie('admin_token', token, { httpOnly: true, maxAge: 24*60*60*1000 });
  res.json({ success: true });
});

router.post('/api/logout', (req, res) => {
  const token = req.cookies?.admin_token;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie('admin_token');
  res.json({ success: true });
});

router.get('/api/check', (req, res) => {
  const token = req.cookies?.admin_token;
  if (!token) return res.json({ authenticated: false });
  const s = db.prepare("SELECT * FROM sessions WHERE token = ? AND expires_at > datetime('now')").get(token);
  res.json({ authenticated: !!s });
});

// ── Analytics ──────────────────────────────────────────
router.get('/api/analytics', apiAuth, (req, res) => {
  res.json({
    totalLinks: db.prepare('SELECT COUNT(*) c FROM links').get().c,
    totalNumbers: db.prepare('SELECT COUNT(*) c FROM numbers WHERE active=1').get().c,
    totalClicks: db.prepare('SELECT COUNT(*) c FROM clicks').get().c,
    uniqueClicks: db.prepare('SELECT COUNT(*) c FROM clicks WHERE is_unique=1').get().c,
    clicksToday: db.prepare("SELECT COUNT(*) c FROM clicks WHERE date(created_at)=date('now')").get().c,
    clicksWeek: db.prepare("SELECT COUNT(*) c FROM clicks WHERE created_at >= datetime('now','-7 days')").get().c
  });
});

// ── Links ──────────────────────────────────────────────
router.get('/api/links', apiAuth, (req, res) => {
  res.json(db.prepare(`
    SELECT l.*,
      COUNT(DISTINCT n.id) numbers_count,
      COUNT(DISTINCT CASE WHEN n.active=1 THEN n.id END) active_numbers,
      COALESCE((SELECT COUNT(*) FROM clicks WHERE link_id=l.id),0) total_clicks,
      COALESCE((SELECT COUNT(*) FROM clicks WHERE link_id=l.id AND is_unique=1),0) unique_clicks
    FROM links l LEFT JOIN numbers n ON n.link_id=l.id
    GROUP BY l.id ORDER BY l.created_at DESC
  `).all());
});

router.post('/api/links', apiAuth, (req, res) => {
  const { slug, name, trigger_message, profile_name } = req.body;
  if (!slug || !name) return res.status(400).json({ error: 'Slug e nome são obrigatórios' });
  if (!/^[a-z0-9\-_]+$/i.test(slug)) return res.status(400).json({ error: 'Slug inválido. Use apenas letras, números, hífens e underscores' });
  try {
    const r = db.prepare('INSERT INTO links (slug,name,trigger_message,profile_name) VALUES (?,?,?,?)').run(slug.toLowerCase(), name, trigger_message||'Olá! Vim pelo anúncio e quero saber mais.', profile_name||'Suporte');
    res.json(db.prepare('SELECT * FROM links WHERE id=?').get(r.lastInsertRowid));
  } catch(e) {
    res.status(400).json({ error: e.message.includes('UNIQUE') ? 'Slug já em uso' : 'Erro interno' });
  }
});

router.put('/api/links/:id', apiAuth, (req, res) => {
  const lk = db.prepare('SELECT * FROM links WHERE id=?').get(req.params.id);
  if (!lk) return res.status(404).json({ error: 'Não encontrado' });
  const { name, trigger_message, profile_name, active } = req.body;
  db.prepare('UPDATE links SET name=?,trigger_message=?,profile_name=?,active=? WHERE id=?').run(
    name??lk.name, trigger_message??lk.trigger_message, profile_name??lk.profile_name,
    active!==undefined?(active?1:0):lk.active, req.params.id
  );
  res.json(db.prepare('SELECT * FROM links WHERE id=?').get(req.params.id));
});

router.delete('/api/links/:id', apiAuth, (req, res) => {
  const lk = db.prepare('SELECT * FROM links WHERE id=?').get(req.params.id);
  if (!lk) return res.status(404).json({ error: 'Não encontrado' });
  try {
    db.transaction(() => {
      if (lk.profile_photo) {
        try { fs.unlinkSync(path.join(__dirname,'../../uploads',lk.profile_photo)); } catch(e) {}
      }
      const numIds = db.prepare('SELECT id FROM numbers WHERE link_id=?').all(req.params.id).map(n => n.id);
      if (numIds.length) {
        const ph = numIds.map(() => '?').join(',');
        db.prepare(`UPDATE clicks SET number_id=NULL WHERE number_id IN (${ph})`).run(...numIds);
        db.prepare(`DELETE FROM visitor_assignments WHERE number_id IN (${ph})`).run(...numIds);
      }
      db.prepare('DELETE FROM clicks WHERE link_id=?').run(req.params.id);
      db.prepare('DELETE FROM visitor_assignments WHERE link_id=?').run(req.params.id);
      db.prepare('DELETE FROM numbers WHERE link_id=?').run(req.params.id);
      db.prepare('DELETE FROM links WHERE id=?').run(req.params.id);
    })();
    res.json({ success: true });
  } catch(e) {
    res.status(500).json({ error: 'Erro ao excluir link' });
  }
});

router.post('/api/links/:id/photo', apiAuth, upload.single('photo'), (req, res) => {
  const lk = db.prepare('SELECT * FROM links WHERE id=?').get(req.params.id);
  if (!lk) return res.status(404).json({ error: 'Não encontrado' });
  if (!req.file) return res.status(400).json({ error: 'Nenhuma imagem enviada' });
  if (lk.profile_photo) { try { fs.unlinkSync(path.join(__dirname,'../../uploads',lk.profile_photo)); } catch(e){} }
  db.prepare('UPDATE links SET profile_photo=? WHERE id=?').run(req.file.filename, req.params.id);
  res.json({ filename: req.file.filename, url: `/uploads/${req.file.filename}` });
});

router.delete('/api/links/:id/photo', apiAuth, (req, res) => {
  const lk = db.prepare('SELECT * FROM links WHERE id=?').get(req.params.id);
  if (!lk) return res.status(404).json({ error: 'Não encontrado' });
  if (lk.profile_photo) { try { fs.unlinkSync(path.join(__dirname,'../../uploads',lk.profile_photo)); } catch(e){} }
  db.prepare('UPDATE links SET profile_photo=NULL WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ── Numbers ────────────────────────────────────────────
router.get('/api/links/:id/numbers', apiAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM numbers WHERE link_id=? ORDER BY position ASC, id ASC').all(req.params.id));
});

router.post('/api/links/:id/numbers', apiAuth, (req, res) => {
  const { phone, label } = req.body;
  if (!phone) return res.status(400).json({ error: 'Telefone obrigatório' });
  const clean = phone.replace(/\D/g,'');
  if (clean.length < 10) return res.status(400).json({ error: 'Número inválido' });
  const maxPos = db.prepare('SELECT MAX(position) m FROM numbers WHERE link_id=?').get(req.params.id);
  const pos = (maxPos?.m ?? -1) + 1;
  const r = db.prepare('INSERT INTO numbers (link_id,phone,label,position) VALUES (?,?,?,?)').run(req.params.id, clean, label||null, pos);
  res.json(db.prepare('SELECT * FROM numbers WHERE id=?').get(r.lastInsertRowid));
});

router.put('/api/numbers/:id', apiAuth, (req, res) => {
  const n = db.prepare('SELECT * FROM numbers WHERE id=?').get(req.params.id);
  if (!n) return res.status(404).json({ error: 'Não encontrado' });
  const { phone, label, active } = req.body;
  db.prepare('UPDATE numbers SET phone=?,label=?,active=? WHERE id=?').run(
    phone ? phone.replace(/\D/g,'') : n.phone,
    label!==undefined ? label : n.label,
    active!==undefined ? (active?1:0) : n.active,
    req.params.id
  );
  res.json(db.prepare('SELECT * FROM numbers WHERE id=?').get(req.params.id));
});

router.delete('/api/numbers/:id', apiAuth, (req, res) => {
  const n = db.prepare('SELECT * FROM numbers WHERE id=?').get(req.params.id);
  if (!n) return res.status(404).json({ error: 'Não encontrado' });
  try {
    db.transaction(() => {
      db.prepare('DELETE FROM visitor_assignments WHERE number_id=?').run(req.params.id);
      db.prepare('UPDATE clicks SET number_id=NULL WHERE number_id=?').run(req.params.id);
      db.prepare('DELETE FROM numbers WHERE id=?').run(req.params.id);
    })();
    res.json({ success: true });
  } catch(e) {
    res.status(500).json({ error: 'Erro ao excluir número' });
  }
});

// ── Clicks ─────────────────────────────────────────────
router.get('/api/clicks', apiAuth, (req, res) => {
  const { link_id, date, limit=100, offset=0 } = req.query;
  const conditions = [];
  const params = [];
  if (link_id) { conditions.push('c.link_id=?'); params.push(link_id); }
  if (date) { conditions.push("date(c.created_at)=?"); params.push(date); }
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const rows = db.prepare(`
    SELECT c.id, c.visitor_id, c.ip, c.is_unique, c.created_at,
      l.name link_name, l.slug, n.phone, n.label
    FROM clicks c
    LEFT JOIN links l ON l.id=c.link_id
    LEFT JOIN numbers n ON n.id=c.number_id
    ${where} ORDER BY c.created_at DESC LIMIT ? OFFSET ?
  `).all(...params, parseInt(limit), parseInt(offset));
  const total = db.prepare(`SELECT COUNT(*) c FROM clicks c ${where}`).get(...params).c;
  res.json({ rows, total });
});

module.exports = router;
