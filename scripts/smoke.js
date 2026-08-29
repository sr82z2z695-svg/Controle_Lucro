'use strict';
/**
 * Teste de fumaça do frontend: carrega a página em jsdom, executa app.js e
 * verifica se login, dashboard, apostas, jogos, casas e ticker renderizam sem erros.
 * Uso: node scripts/smoke.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const errors = [];

async function main() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push('jsdomError: ' + e.message));
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));

  const dom = new JSDOM(html, {
    url: BASE + '/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const { window } = dom;

  // polyfills mínimos para o app rodar dentro do jsdom
  window.fetch = (url, opts = {}) => {
    const u = String(url).startsWith('http') ? url : BASE + url;
    return fetch(u, opts);
  };
  window.EventSource = class {
    constructor() { this.readyState = 0; }
    addEventListener() {}
    close() {}
  };
  window.confirm = () => true;
  window.prompt = () => '10';
  window.alert = () => {};

  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  window.eval(appJs);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => window.document.querySelector(s);

  // --- login ---
  const email = 'smoke' + Date.now() + '@teste.com';
  let res = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Smoke Test', email, password: '123456' }),
  });
  const auth = await res.json();
  window.localStorage.setItem('bc_token', auth.token);

  // prepara dados antes de abrir a página (o SSE não funciona no jsdom)
  const token = auth.token;
  const bms = await (await fetch(BASE + '/api/bookmakers', { headers: { Authorization: 'Bearer ' + token } })).json();
  await fetch(BASE + '/api/transactions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ bookmaker_id: bms.bookmakers[0].id, type: 'deposit', amount: 500, note: 'teste' }),
  });
  await fetch(BASE + '/api/bets', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ home: 'Smoke FC', away: 'Teste United', market: '1X2', selection: 'Casa', stake: 10, odd: 2.0, prob: 55, bookmaker_id: bms.bookmakers[0].id }),
  });
  await fetch(BASE + '/api/bets', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ home: 'Alpha', away: 'Beta', market: 'Over/Under gols', selection: 'Over 2.5', line: 2.5, stake: 20, odd: 1.85, prob: 60, bookmaker_id: bms.bookmakers[1].id }),
  });

  // recarrega a página para o app já iniciar autenticado
  const dom2 = new JSDOM(html, { url: BASE + '/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w2 = dom2.window;
  w2.fetch = window.fetch;
  w2.EventSource = window.EventSource;
  w2.confirm = () => true; w2.prompt = () => '10'; w2.alert = () => {};
  w2.localStorage.setItem('bc_token', auth.token);
  w2.eval(appJs);
  w2.document.dispatchEvent(new w2.Event('DOMContentLoaded'));
  await wait(9000);

  const $$ = (s) => w2.document.querySelector(s);
  const report = {};
  report.loginOculto = $$('#auth-screen').classList.contains('hidden');
  report.appVisivel = !$$('#app').classList.contains('hidden');
  report.kpis = w2.document.querySelectorAll('#kpi-grid .kpi').length;
  report.graficoEvolucao = ($$('#chart-evolution').innerHTML || '').includes('<svg');
  report.tickerItens = w2.document.querySelectorAll('#ticker-track .ticker-item').length;

  // navega para apostas
  w2.document.querySelector('[data-view="bets"]').dispatchEvent(new w2.Event('click'));
  await wait(1200);
  report.linhasApostas = w2.document.querySelectorAll('#table-bets tbody tr').length;

  // navega para jogos
  w2.document.querySelector('[data-view="games"]').dispatchEvent(new w2.Event('click'));
  await wait(1200);
  report.jogos = w2.document.querySelectorAll('#games-list .game').length;
  report.oportunidades = w2.document.querySelectorAll('#opportunities .opp-card').length;
  report.bilhetes = w2.document.querySelectorAll('#tickets .ticket-card').length;

  // navega para casas
  w2.document.querySelector('[data-view="houses"]').dispatchEvent(new w2.Event('click'));
  await wait(1000);
  report.casas = w2.document.querySelectorAll('#houses-grid .house-card').length;

  // navega para nova aposta
  w2.document.querySelector('[data-view="newbet"]').dispatchEvent(new w2.Event('click'));
  await wait(800);
  report.resumo = ($$('#bet-summary').innerHTML || '').includes('Lucro previsto');
  report.casasNoSelect = w2.document.querySelectorAll('#bet-bookmaker option').length;

  console.log('\n=== SMOKE TEST ===');
  Object.entries(report).forEach(([k, v]) => console.log(`  ${k.padEnd(22)} ${v}`));
  console.log('\n  erros de runtime:', errors.length ? errors : 'nenhum');
  const ok = report.loginOculto && report.appVisivel && report.kpis > 0 && report.linhasApostas > 0 && report.jogos > 0 && errors.length === 0;
  console.log(`\n  resultado: ${ok ? '✅ OK' : '❌ FALHOU'}\n`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
