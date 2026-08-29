'use strict';
const config = require('../config');
const sofascore = require('./sofascore');
const espn = require('./espn');
const apifootball = require('./apifootball');
const footballdata = require('./footballdata');
const demo = require('./demo');

const REGISTRY = { sofascore, espn, apifootball, footballdata, demo };

const cache = new Map();      // chave -> { at, value }
const health = new Map();     // provedor -> { ok, error, at, ms }
const cooldown = new Map();   // provedor -> timestamp até o qual não tentar de novo

const COOLDOWN_MS = Number(process.env.PROVIDER_COOLDOWN_MS || 5 * 60_000);
const PROVIDER_TIMEOUT = Number(process.env.PROVIDER_TIMEOUT || 9_000);

/** Limita o tempo de cada provedor para não travar a resposta. */
function withTimeout(promise, ms, name) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${name}: tempo esgotado (${ms}ms)`)), ms)),
  ]);
}

function cacheGet(key, ttl) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  return null;
}
function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
  // evita crescimento infinito
  if (cache.size > 300) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 60);
    oldest.forEach(([k]) => cache.delete(k));
  }
  return value;
}

function markHealth(name, ok, error, ms) {
  health.set(name, { ok, error: ok ? null : String(error?.message || error), at: Date.now(), ms });
}

function getHealth() {
  return Object.fromEntries([...health.entries()].map(([k, v]) => [k, v]));
}

/**
 * Busca os jogos do dia percorrendo a cadeia de provedores.
 * @param {string} dateStr  YYYY-MM-DD
 * @param {object} keys     { API_FOOTBALL_KEY, FOOTBALL_DATA_KEY }
 * @param {boolean} force   ignora cache
 */
async function getMatches(dateStr, keys = {}, force = false) {
  const cacheKey = `matches:${dateStr}`;
  if (force) clearCooldowns(); // atualização manual: tenta todos de novo
  const cached = cache.get(cacheKey);

  if (cached && !force) {
    if (Date.now() - cached.at < config.CACHE_LIVE) return cached.value;
    // dado vencido: devolve imediatamente e revalida em segundo plano
    revalidate(dateStr, keys);
    return { ...cached.value, stale: true };
  }

  return runChain(dateStr, keys);
}

/** Executa a cadeia e guarda o resultado (usado também pela revalidação). */
async function runChain(dateStr, keys) {
  const cacheKey = `matches:${dateStr}`;
  const errors = {};
  const order = config.PROVIDERS.length ? config.PROVIDERS : ['sofascore', 'espn', 'demo'];

  for (const name of order) {
    const provider = REGISTRY[name];
    if (!provider) continue;

    // provedor que falhou recentemente fica em quarentena por alguns minutos
    const until = cooldown.get(name) || 0;
    if (until > Date.now()) {
      errors[name] = `em quarentena até ${new Date(until).toLocaleTimeString('pt-BR')} (falha recente)`;
      continue;
    }

    const t0 = Date.now();
    try {
      let matches;
      if (name === 'apifootball') matches = await withTimeout(provider.fetchAll(dateStr, keys.API_FOOTBALL_KEY || config.API_FOOTBALL_KEY), PROVIDER_TIMEOUT, name);
      else if (name === 'footballdata') matches = await withTimeout(provider.fetchAll(dateStr, keys.FOOTBALL_DATA_KEY || config.FOOTBALL_DATA_KEY), PROVIDER_TIMEOUT, name);
      else matches = await withTimeout(provider.fetchAll(dateStr), PROVIDER_TIMEOUT, name);

      if (!Array.isArray(matches) || matches.length === 0) throw new Error('resposta vazia');

      markHealth(name, true, null, Date.now() - t0);
      cooldown.delete(name);
      const result = {
        provider: name,
        label: provider.label,
        demo: name === 'demo',
        matches,
        errors,
        fetchedAt: new Date().toISOString(),
      };
      return cacheSet(cacheKey, result);
    } catch (err) {
      errors[name] = String(err?.message || err);
      markHealth(name, false, err, Date.now() - t0);
      cooldown.set(name, Date.now() + COOLDOWN_MS);
    }
  }

  // Nunca chega aqui porque "demo" sempre funciona, mas por segurança:
  const fallback = {
    provider: 'demo', label: demo.label, demo: true, matches: demo.generate(dateStr), errors, fetchedAt: new Date().toISOString(),
  };
  return cacheSet(cacheKey, fallback);
}

/** Libera a quarentena dos provedores (usado ao salvar uma nova chave de API). */
function clearCooldowns() {
  cooldown.clear();
}

let revalidating = false;
/** Atualiza o cache em segundo plano sem bloquear quem chamou. */
function revalidate(dateStr, keys) {
  if (revalidating) return;
  revalidating = true;
  runChain(dateStr, keys)
    .catch(() => { /* silencioso */ })
    .finally(() => { revalidating = false; });
}

/** Odds adicionais para um jogo específico (quando o provedor suporta). */
async function getOdds(match, keys = {}) {
  if (!match) return null;
  const cacheKey = `odds:${match.provider}:${match.providerId}`;
  const cached = cacheGet(cacheKey, config.CACHE_DAY);
  if (cached !== null) return cached;

  let odds = null;
  try {
    if (match.provider === 'sofascore') odds = await sofascore.fetchOdds(match.providerId);
    else if (match.provider === 'apifootball') odds = await apifootball.fetchOdds(match.providerId, keys.API_FOOTBALL_KEY || config.API_FOOTBALL_KEY);
  } catch { odds = null; }
  return cacheSet(cacheKey, odds || null);
}

module.exports = { getMatches, getOdds, getHealth, REGISTRY, cache, cacheSet, cacheGet, clearCooldowns };
