'use strict';
const express = require('express');
const db = require('../db');
const config = require('../config');
const { hashPassword, verifyPassword, signToken, newId, authRequired } = require('../auth');

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function publicUser(u) {
  let settings = {};
  try { settings = JSON.parse(u.settings || '{}'); } catch { /* */ }
  return { id: u.id, name: u.name, email: u.email, base_bankroll: u.base_bankroll, settings, created_at: u.created_at };
}

router.post('/register', (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || String(name).trim().length < 2) return res.status(400).json({ error: 'Informe seu nome (mínimo 2 caracteres).' });
  if (!email || !EMAIL_RE.test(String(email).trim())) return res.status(400).json({ error: 'E-mail inválido.' });
  if (!password || String(password).length < 6) return res.status(400).json({ error: 'A senha deve ter no mínimo 6 caracteres.' });

  const emailNorm = String(email).trim().toLowerCase();
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(emailNorm);
  if (exists) return res.status(409).json({ error: 'Este e-mail já está cadastrado.' });

  const id = newId('u_');
  const now = new Date().toISOString();
  const defaultSettings = JSON.stringify({
    auto_settle: 1,
    kelly_fraction: 0.25,
    kelly_cap: 0.05,
    model_weight: null,
    min_ev: 0.02,
    show_demo_warning: 1,
  });

  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, base_bankroll, settings, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`
  ).run(id, emailNorm, String(name).trim(), hashPassword(String(password)), defaultSettings, now);

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  const token = signToken(user);
  res.cookie('bc_token', token, cookieOptions(req));
  return res.status(201).json({ token, user: publicUser(user) });
});

router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Informe e-mail e senha.' });
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  if (!user || !verifyPassword(String(password), user.password_hash)) {
    return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }
  const token = signToken(user);
  res.cookie('bc_token', token, cookieOptions(req));
  return res.json({ token, user: publicUser(user) });
});

router.post('/logout', (req, res) => {
  res.clearCookie('bc_token', { path: '/' });
  return res.json({ ok: true });
});

router.get('/me', authRequired, (req, res) => res.json({ user: publicUser(req.user) }));

function cookieOptions(req) {
  const proto = req.get('x-forwarded-proto') || req.protocol;
  const secure = proto === 'https' || config.IS_PROD;
  return {
    httpOnly: true,
    sameSite: secure ? 'none' : 'lax',
    secure,
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  };
}

module.exports = router;
