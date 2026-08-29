'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
require('dotenv').config();

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// Secret usado para assinar os tokens de sessão.
// Se não existir via .env, geramos e persistimos em data/.session-secret
// (assim as sessões continuam válidas após reiniciar o servidor).
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  const secretFile = path.join(DATA_DIR, '.session-secret');
  if (fs.existsSync(secretFile)) {
    JWT_SECRET = fs.readFileSync(secretFile, 'utf8').trim();
  } else {
    JWT_SECRET = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(secretFile, JWT_SECRET, { mode: 0o600 });
  }
}

const config = {
  ROOT,
  DATA_DIR,
  DB_PATH: process.env.DB_PATH || path.join(DATA_DIR, 'betcontrol.db'),
  PORT: Number(process.env.PORT || 3000),
  JWT_SECRET,
  TZ: process.env.TZ || 'America/Sao_Paulo',
  IS_PROD: process.env.NODE_ENV === 'production',

  // Ordem dos provedores de dados (separado por vírgula).
  // Opções: sofascore, espn, apifootball, footballdata, demo
  PROVIDERS: (process.env.FOOTBALL_PROVIDER || 'sofascore,espn,apifootball,footballdata,demo')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),

  // Proxy opcional para o Sofascore (que bloqueia IPs de datacenter).
  // Ex.: SOFASCORE_PROXY_URL=https://meu-proxy.exemplo.com/?url={url}
  SOFASCORE_PROXY_URL: process.env.SOFASCORE_PROXY_URL || '',
  ANY_PROXY_URL: process.env.ANY_PROXY_URL || '',

  // Chaves de API (globais; também podem ser definidas por usuário em Configurações)
  API_FOOTBALL_KEY: process.env.API_FOOTBALL_KEY || '',
  FOOTBALL_DATA_KEY: process.env.FOOTBALL_DATA_KEY || '',
  THESPORTSDB_KEY: process.env.THESPORTSDB_KEY || '',

  // Tempos de cache (ms)
  CACHE_LIVE: Number(process.env.CACHE_LIVE || 20_000),
  CACHE_DAY: Number(process.env.CACHE_DAY || 240_000),
  CACHE_STATS: Number(process.env.CACHE_STATS || 600_000),

  // Intervalo do worker de fechamento automático (ms)
  AUTO_SETTLE_INTERVAL: Number(process.env.AUTO_SETTLE_INTERVAL || 60_000),
};

module.exports = config;
