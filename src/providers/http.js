'use strict';
const config = require('../config');

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
  'Cache-Control': 'no-cache',
};

/**
 * Aplica o proxy configurado (necessário para o Sofascore, que bloqueia
 * requisições vindas de IPs de datacenter).
 * Suporta templates com o placeholder {url}.
 */
function applyProxy(url, proxyTemplate, provider) {
  const tpl = proxyTemplate || config.ANY_PROXY_URL;
  if (!tpl) return url;
  if (tpl.includes('{url}')) return tpl.replace('{url}', encodeURIComponent(url));
  return tpl + encodeURIComponent(url);
}

/**
 * @param {object} opts
 * @param {boolean} opts.plain  envia a requisição SEM headers de navegador.
 *   Descobrimos que a ESPN bloqueia (403) requisições com headers de navegador
 *   vindas de datacenter, mas responde normalmente a requisições simples.
 */
async function httpGet(url, { timeout = 12000, headers = {}, provider = '', plain = false } = {}) {
  let finalUrl = url;
  if (provider === 'sofascore' && config.SOFASCORE_PROXY_URL) {
    finalUrl = applyProxy(url, config.SOFASCORE_PROXY_URL, provider);
  } else if (provider && config.ANY_PROXY_URL && provider !== 'sofascore') {
    finalUrl = applyProxy(url, config.ANY_PROXY_URL, provider);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(finalUrl, {
      headers: plain ? { ...headers } : { ...BROWSER_HEADERS, ...headers },
      signal: ctrl.signal,
      redirect: 'follow',
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`HTTP ${res.status}${body ? ` ${body.slice(0, 120)}` : ''}`);
      err.status = res.status;
      throw err;
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      const err = new Error('Resposta não é JSON: ' + text.slice(0, 120));
      err.status = 502;
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Executa promessas em paralelo aceitando falhas individuais. */
async function allSettledValues(promises) {
  const results = await Promise.all(promises.map((p) => p.then((v) => v).catch((e) => null)));
  return results.filter(Boolean);
}

module.exports = { httpGet, applyProxy, allSettledValues, BROWSER_HEADERS };
