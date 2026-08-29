'use strict';
const express = require('express');
const db = require('../db');
const { newId, authRequired } = require('../auth');
const hub = require('../hub');

const router = express.Router();
router.use(authRequired);

const num = (v, d = 0) => {
  const n = Number(String(v ?? '').toString().replace(/\s/g, '').replace(',', '.'));
  return isFinite(n) ? n : d;
};

router.get('/', (req, res) => {
  const rows = db.prepare(`
    SELECT t.*, bm.name AS bookmaker_name, bm.color AS bookmaker_color, bm.initials AS bookmaker_initials
    FROM transactions t LEFT JOIN bookmakers bm ON bm.id = t.bookmaker_id
    WHERE t.user_id = ? ORDER BY t.created_at DESC LIMIT 500
  `).all(req.user.id);
  res.json({ transactions: rows });
});

router.post('/', (req, res) => {
  const { bookmaker_id, type, amount, note, created_at } = req.body || {};
  const amountNum = Math.abs(num(amount, 0));
  if (!['deposit', 'withdraw', 'bonus'].includes(type)) return res.status(400).json({ error: 'Tipo inválido.' });
  if (amountNum <= 0) return res.status(400).json({ error: 'Informe um valor maior que zero.' });
  if (bookmaker_id) {
    const bm = db.prepare('SELECT id FROM bookmakers WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(bookmaker_id, req.user.id);
    if (!bm) return res.status(400).json({ error: 'Casa de apostas inválida.' });
  }

  const id = newId('tx_');
  const when = created_at ? new Date(created_at).toISOString() : new Date().toISOString();
  db.prepare(`INSERT INTO transactions (id, user_id, bookmaker_id, type, amount, note, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, req.user.id, bookmaker_id || null, type, amountNum, note || null, when);

  hub.publish(req.user.id, 'transactions', { action: 'created' });
  const row = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
  res.status(201).json({ transaction: row });
});

router.delete('/:id', (req, res) => {
  const info = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (!info.changes) return res.status(404).json({ error: 'Lançamento não encontrado.' });
  hub.publish(req.user.id, 'transactions', { action: 'deleted', id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
