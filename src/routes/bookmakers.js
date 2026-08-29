'use strict';
const express = require('express');
const db = require('../db');
const { newId, authRequired } = require('../auth');
const hub = require('../hub');

const router = express.Router();
router.use(authRequired);

function shape(bm) {
  return { ...bm, is_custom: bm.user_id != null };
}

/* --------------------------- Casas de apostas --------------------------- */
router.get('/', (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM bookmakers
     WHERE (user_id IS NULL OR user_id = ?) AND archived = 0
     ORDER BY (user_id IS NULL) DESC, sort_order ASC, name ASC`
  ).all(req.user.id);
  res.json({ bookmakers: rows.map(shape) });
});

router.post('/', (req, res) => {
  const { name, color, accent, initials, logo_url } = req.body || {};
  if (!name || String(name).trim().length < 2) return res.status(400).json({ error: 'Informe o nome da casa.' });
  const cleanName = String(name).trim();
  const dup = db.prepare('SELECT id FROM bookmakers WHERE (user_id IS NULL OR user_id = ?) AND lower(name) = lower(?)').get(req.user.id, cleanName);
  if (dup) return res.status(409).json({ error: 'Esta casa já está cadastrada.' });

  const id = newId('bm_');
  const initialsClean = String(initials || '').trim().slice(0, 3).toUpperCase()
    || cleanName.replace(/[^A-Za-z0-9À-ÿ]/g, '').slice(0, 2).toUpperCase()
    || cleanName.slice(0, 2).toUpperCase();

  db.prepare(`INSERT INTO bookmakers (id, user_id, name, color, accent, initials, logo_url, sort_order, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`)
    .run(id, req.user.id, cleanName, color || '#3B5BDB', accent || '#FFFFFF', initialsClean, logo_url || null, new Date().toISOString());

  const row = db.prepare('SELECT * FROM bookmakers WHERE id = ?').get(id);
  hub.publish(req.user.id, 'bookmakers', { action: 'created', bookmaker: shape(row) });
  res.status(201).json({ bookmaker: shape(row) });
});

router.patch('/:id', (req, res) => {
  const bm = db.prepare('SELECT * FROM bookmakers WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(req.params.id, req.user.id);
  if (!bm) return res.status(404).json({ error: 'Casa não encontrada.' });
  if (bm.user_id === null) return res.status(403).json({ error: 'As casas padrão não podem ser editadas. Cadastre uma casa personalizada.' });

  const { name, color, accent, initials, logo_url } = req.body || {};
  db.prepare(`UPDATE bookmakers SET
      name = COALESCE(?, name), color = COALESCE(?, color), accent = COALESCE(?, accent),
      initials = COALESCE(?, initials), logo_url = ?
    WHERE id = ? AND user_id = ?`)
    .run(
      name ? String(name).trim() : null,
      color || null, accent || null,
      initials ? String(initials).trim().slice(0, 3).toUpperCase() : null,
      logo_url === undefined ? bm.logo_url : (logo_url || null),
      bm.id, req.user.id
    );
  const row = db.prepare('SELECT * FROM bookmakers WHERE id = ?').get(bm.id);
  hub.publish(req.user.id, 'bookmakers', { action: 'updated', bookmaker: shape(row) });
  res.json({ bookmaker: shape(row) });
});

router.delete('/:id', (req, res) => {
  const bm = db.prepare('SELECT * FROM bookmakers WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(req.params.id, req.user.id);
  if (!bm) return res.status(404).json({ error: 'Casa não encontrada.' });
  if (bm.user_id === null) {
    // casas padrão: apenas "ocultamos" para este usuário
    db.prepare('UPDATE bookmakers SET archived = 1 WHERE id = ? AND user_id IS NULL').run(bm.id);
  } else {
    db.prepare('UPDATE bets SET bookmaker_id = NULL WHERE bookmaker_id = ? AND user_id = ?').run(bm.id, req.user.id);
    db.prepare('DELETE FROM transactions WHERE bookmaker_id = ? AND user_id = ?').run(bm.id, req.user.id);
    db.prepare('DELETE FROM bookmakers WHERE id = ? AND user_id = ?').run(bm.id, req.user.id);
  }
  hub.publish(req.user.id, 'bookmakers', { action: 'deleted', id: bm.id });
  res.json({ ok: true });
});

/* --------------------------- Depósitos / Saques --------------------------- */
router.get('/:id/transactions', (req, res) => {
  const rows = db.prepare('SELECT * FROM transactions WHERE user_id = ? AND bookmaker_id = ? ORDER BY created_at DESC')
    .all(req.user.id, req.params.id);
  res.json({ transactions: rows });
});

module.exports = router;
