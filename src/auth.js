'use strict';
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const config = require('./config');

const TOKEN_TTL = '30d';

function hashPassword(plain) {
  return bcrypt.hashSync(plain, 10);
}
function verifyPassword(plain, hash) {
  try {
    return bcrypt.compareSync(plain, hash);
  } catch {
    return false;
  }
}

function signToken(user) {
  return jwt.sign({ uid: user.id, email: user.email }, config.JWT_SECRET, { expiresIn: TOKEN_TTL });
}
function verifyToken(token) {
  try {
    return jwt.verify(token, config.JWT_SECRET);
  } catch {
    return null;
  }
}

function newId(prefix = '') {
  return prefix + crypto.randomUUID();
}

/**
 * Aceita o token via header Authorization: Bearer <token>, cookie ou ?token=
 * (o último é necessário para EventSource, que não envia headers).
 */
function readToken(req) {
  const auth = req.get('authorization');
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  if (req.cookies && req.cookies.bc_token) return req.cookies.bc_token;
  if (req.query && typeof req.query.token === 'string' && req.query.token) return req.query.token;
  return null;
}

function authRequired(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Não autenticado' });
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });

  const db = require('./db');
  const user = db.prepare('SELECT id, email, name, base_bankroll, settings, created_at FROM users WHERE id = ?').get(payload.uid);
  if (!user) return res.status(401).json({ error: 'Usuário não encontrado' });

  let settings = {};
  try { settings = JSON.parse(user.settings || '{}'); } catch { settings = {}; }
  req.user = { ...user, settings };
  req.token = token;
  return next();
}

module.exports = { hashPassword, verifyPassword, signToken, verifyToken, newId, authRequired, readToken, TOKEN_TTL };
