'use strict';
const express = require('express');
const db = require('../db');
const { authRequired, hashPassword, verifyPassword } = require('../auth');
const hub = require('../hub');
const providers = require('../providers');

const router = express.Router();
router.use(authRequired);

const ALLOWED = [
  'auto_settle', 'kelly_fraction', 'kelly_cap', 'model_weight', 'min_ev',
  'api_football_key', 'football_data_key', 'thesportsdb_key',
  'leagues', 'show_demo_warning', 'ticker_speed', 'ticker_enabled',
  'theme', 'bankroll_alert',
];

router.get('/', (req, res) => {
  const s = req.user.settings || {};
  const mask = (v) => (v ? '••••••••' + String(v).slice(-4) : '');
  res.json({
    settings: {
      ...s,
      api_football_key: mask(s.api_football_key),
      football_data_key: mask(s.football_data_key),
      thesportsdb_key: mask(s.thesportsdb_key),
    },
    user: { id: req.user.id, name: req.user.name, email: req.user.email, base_bankroll: req.user.base_bankroll },
  });
});

router.put('/', (req, res) => {
  const body = req.body || {};
  const current = req.user.settings || {};
  const next = { ...current };

  for (const key of ALLOWED) {
    if (body[key] === undefined) continue;
    // Não sobrescreve chaves mascaradas
    if (['api_football_key', 'football_data_key', 'thesportsdb_key'].includes(key)) {
      if (String(body[key]).includes('••')) continue;
    }
    next[key] = body[key];
  }

  if (body.base_bankroll !== undefined) {
    const v = Number(String(body.base_bankroll).replace(',', '.')) || 0;
    db.prepare('UPDATE users SET base_bankroll = ? WHERE id = ?').run(v, req.user.id);
  }
  if (body.name && String(body.name).trim().length >= 2) {
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(body.name).trim(), req.user.id);
  }

  db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify(next), req.user.id);

  // se alguma chave de API mudou, libera a quarentena dos provedores
  if (['api_football_key', 'football_data_key', 'thesportsdb_key'].some((k) => body[k] !== undefined)) {
    providers.clearCooldowns();
  }

  hub.publish(req.user.id, 'settings', { action: 'updated' });
  res.json({ ok: true, settings: next });
});

router.post('/password', (req, res) => {
  const { current_password, new_password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(String(current_password || ''), user.password_hash)) {
    return res.status(400).json({ error: 'Senha atual incorreta.' });
  }
  if (!new_password || String(new_password).length < 6) {
    return res.status(400).json({ error: 'A nova senha deve ter no mínimo 6 caracteres.' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(new_password)), req.user.id);
  res.json({ ok: true });
});

module.exports = router;
