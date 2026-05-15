const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../database');

function escHtml(t) {
  return String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

router.get('/:slug', (req, res) => {
  const { slug } = req.params;
  const link = db.prepare('SELECT * FROM links WHERE slug = ? AND active = 1').get(slug);
  if (!link) return res.status(404).send(errorPage('Link não encontrado ou inativo.'));

  let visitorId = req.cookies?.zr_vid;
  const isNew = !visitorId;
  if (!visitorId) visitorId = uuidv4();

  const assignment = db.prepare(`
    SELECT va.*, n.active as num_active FROM visitor_assignments va
    JOIN numbers n ON n.id = va.number_id
    WHERE va.visitor_id = ? AND va.link_id = ?
  `).get(visitorId, link.id);

  let targetNumber;
  let isUnique = assignment ? 0 : 1;

  if (assignment && assignment.num_active) {
    targetNumber = db.prepare('SELECT * FROM numbers WHERE id = ?').get(assignment.number_id) || null;
  }

  if (!targetNumber) {
    const activeNumbers = db.prepare('SELECT * FROM numbers WHERE link_id = ? AND active = 1 ORDER BY position ASC').all(link.id);
    if (activeNumbers.length === 0) return res.status(503).send(errorPage('Nenhum número disponível no momento.'));
    const idx = link.queue_index % activeNumbers.length;
    targetNumber = activeNumbers[idx];
    db.prepare('UPDATE links SET queue_index = ? WHERE id = ?').run(link.queue_index + 1, link.id);
    db.prepare('INSERT OR REPLACE INTO visitor_assignments (visitor_id, link_id, number_id) VALUES (?, ?, ?)').run(visitorId, link.id, targetNumber.id);
  }

  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
  db.prepare('INSERT INTO clicks (link_id, number_id, visitor_id, ip, is_unique) VALUES (?, ?, ?, ?, ?)').run(link.id, targetNumber.id, visitorId, ip, isUnique);
  db.prepare('UPDATE numbers SET total_clicks = total_clicks + 1 WHERE id = ?').run(targetNumber.id);

  res.cookie('zr_vid', visitorId, { maxAge: 365 * 24 * 60 * 60 * 1000, httpOnly: true });

  const phone = targetNumber.phone.replace(/\D/g, '');
  const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(link.trigger_message)}`;
  const photoUrl = link.profile_photo ? `/uploads/${link.profile_photo}` : null;

  res.send(previewPage(link.profile_name, photoUrl, waUrl));
});

function previewPage(name, photo, waUrl) {
  const avatar = photo
    ? `<img src="${escHtml(photo)}" alt="${escHtml(name)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`
    : `<svg viewBox="0 0 24 24" fill="#475569" width="44" height="44"><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/></svg>`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>Redirecionando...</title><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet"><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Inter',sans-serif;background:linear-gradient(135deg,#0a0a0f 0%,#0f1419 100%);min-height:100vh;display:flex;align-items:center;justify-content:center;color:#f1f5f9}.card{background:#13131e;border:1px solid #1e2030;border-radius:24px;padding:48px 40px;text-align:center;max-width:360px;width:90%;box-shadow:0 24px 64px rgba(0,0,0,.5);animation:up .4s cubic-bezier(.16,1,.3,1)}@keyframes up{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:translateY(0)}}.avatar{width:88px;height:88px;border-radius:50%;margin:0 auto 20px;border:3px solid #25D366;display:flex;align-items:center;justify-content:center;background:#1e2030;overflow:hidden;box-shadow:0 0 0 6px rgba(37,211,102,.1)}.pname{font-size:18px;font-weight:600;margin-bottom:6px;color:#f1f5f9}.badge{display:inline-flex;align-items:center;gap:5px;background:rgba(37,211,102,.12);color:#25D366;font-size:12px;font-weight:500;padding:4px 10px;border-radius:20px;margin-bottom:28px}.badge svg{width:13px;height:13px}.msg{color:#64748b;font-size:14px;margin-bottom:20px}.bar{height:3px;background:#1e2030;border-radius:2px;overflow:hidden}.fill{height:100%;background:linear-gradient(90deg,#25D366,#128C7E);animation:prog 2s linear forwards;border-radius:2px}@keyframes prog{from{width:0}to{width:100%}}.dot{display:inline-block;width:5px;height:5px;border-radius:50%;background:#25D366;animation:bl 1.2s infinite;margin:0 2px}.dot:nth-child(2){animation-delay:.2s}.dot:nth-child(3){animation-delay:.4s}@keyframes bl{0%,80%,100%{opacity:.25}40%{opacity:1}}</style></head><body><div class="card"><div class="avatar">${avatar}</div><div class="pname">${escHtml(name)}</div><div class="badge"><svg viewBox="0 0 24 24" fill="#25D366"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>WhatsApp</div><p class="msg">Redirecionando você <span class="dot"></span><span class="dot"></span><span class="dot"></span></p><div class="bar"><div class="fill"></div></div></div><script>setTimeout(()=>{window.location.href="${waUrl}"},2000)</script></body></html>`;
}

function errorPage(msg) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>Erro</title><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap" rel="stylesheet"><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Inter',sans-serif;background:#0a0a0f;min-height:100vh;display:flex;align-items:center;justify-content:center;color:#94a3b8;text-align:center;padding:20px}p{font-size:16px}</style></head><body><div><p>${msg}</p></div></body></html>`;
}

module.exports = router;
