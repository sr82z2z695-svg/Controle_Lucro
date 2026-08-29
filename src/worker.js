'use strict';
/**
 * Worker em segundo plano:
 *  1. Fecha automaticamente as apostas pendentes usando os resultados ao vivo.
 *  2. Transmite atualizações do ticker/resultados para os clientes conectados (SSE).
 */
const db = require('./db');
const config = require('./config');
const providers = require('./providers');
const { evaluateBet } = require('./services/settle');
const { todayISO } = require('./util');
const hub = require('./hub');

function settingsOf(user) {
  try { return JSON.parse(user.settings || '{}'); } catch { return {}; }
}

function userKeys(settings) {
  return {
    API_FOOTBALL_KEY: settings.api_football_key || '',
    FOOTBALL_DATA_KEY: settings.football_data_key || '',
  };
}

async function autoSettle() {
  const users = db.prepare('SELECT * FROM users').all();
  let settledCount = 0;

  for (const user of users) {
    const settings = settingsOf(user);
    if (settings.auto_settle === 0) continue;

    const pending = db.prepare(`
      SELECT * FROM bets WHERE user_id = ? AND status = 'pending' AND external_id IS NOT NULL AND auto_settle = 1
    `).all(user.id);
    if (pending.length === 0) continue;

    const dates = new Set();
    pending.forEach((b) => {
      const d = b.event_date ? String(b.event_date).slice(0, 10) : todayISO();
      dates.add(d);
    });

    const resultsByProviderId = {};
    for (const date of dates) {
      try {
        const result = await providers.getMatches(date, userKeys(settings));
        (result.matches || []).forEach((m) => {
          resultsByProviderId[String(m.providerId)] = {
            home: m.home.score, away: m.away.score, status: m.status,
          };
          resultsByProviderId[String(m.id)] = {
            home: m.home.score, away: m.away.score, status: m.status,
          };
        });
      } catch { /* provedor indisponível neste ciclo */ }
    }

    for (const bet of pending) {
      let legs = [];
      if (bet.is_multiple) { try { legs = JSON.parse(bet.legs || '[]'); } catch { legs = []; } }

      // ignora apostas de jogos que ainda nem começaram (status NS)
      const ids = bet.is_multiple
        ? legs.map((l) => String(l.external_id || '')).filter(Boolean)
        : [String(bet.external_id || '')];
      const anyStarted = ids.some((id) => resultsByProviderId[id] && resultsByProviderId[id].status !== 'NS');
      if (!anyStarted) continue;

      const outcome = evaluateBet(bet, resultsByProviderId);
      if (!outcome) continue;

      const stake = Number(bet.stake) || 0;
      const profit = stake * outcome.unit;
      const returnAmount = stake + profit;
      const status = outcome.outcome === 'won' ? 'won' : outcome.outcome === 'void' ? 'void' : profit >= 0 ? 'won' : 'lost';
      const now = new Date().toISOString();

      db.prepare(`UPDATE bets SET status = ?, return_amount = ?, profit = ?, settled_at = ?, settled_by = 'auto', updated_at = ?
                  WHERE id = ? AND user_id = ? AND status = 'pending'`)
        .run(status, returnAmount, profit, now, now, bet.id, user.id);

      settledCount++;
      const row = db.prepare(`SELECT b.*, bm.name AS bookmaker_name, bm.color AS bookmaker_color,
          bm.accent AS bookmaker_accent, bm.initials AS bookmaker_initials, bm.logo_url AS bookmaker_logo
        FROM bets b LEFT JOIN bookmakers bm ON bm.id = b.bookmaker_id WHERE b.id = ?`).get(bet.id);

      hub.publish(user.id, 'bets', { action: 'settled', bet: { ...row, legs: bet.legs ? JSON.parse(bet.legs) : null } });
      hub.publish(user.id, 'toast', {
        type: status === 'won' ? 'success' : status === 'lost' ? 'error' : 'info',
        message: status === 'won'
          ? `🏆 Green! ${bet.home || bet.selection || 'Aposta'} — +${profit.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
          : status === 'lost'
            ? `❌ Red. ${bet.home || bet.selection || 'Aposta'} — -${stake.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
            : `↩️ Aposta anulada — stake devolvida.`,
      });
    }
  }
  return settledCount;
}

async function broadcastLive() {
  // só busca dados se houver clientes conectados
  if (hub.count() === 0) return;
  const users = db.prepare('SELECT id, settings FROM users').all();
  const date = todayISO();
  for (const user of users) {
    if (!hub.clients.has(user.id) || hub.clients.get(user.id).size === 0) continue;
    try {
      const result = await providers.getMatches(date, userKeys(settingsOf(user)));
      const ticker = (result.matches || [])
        .filter((m) => ['LIVE', 'HT', 'FT'].includes(m.status))
        .map((m) => ({
          id: m.id, league: m.league, status: m.status, minute: m.minute ?? null,
          home: m.home.name, away: m.away.name, homeScore: m.home.score, awayScore: m.away.score,
        }));
      hub.publish(user.id, 'live', { provider: result.provider, demo: result.demo, ticker, at: new Date().toISOString() });
    } catch { /* silencioso */ }
  }
}

let timer = null;
function start() {
  if (timer) return;
  const tick = async () => {
    try { await autoSettle(); } catch (e) { console.error('[worker] auto-settle:', e.message); }
    try { await broadcastLive(); } catch (e) { console.error('[worker] live:', e.message); }
  };
  timer = setInterval(tick, config.AUTO_SETTLE_INTERVAL);
  // primeira execução 10s após subir
  setTimeout(tick, 10_000);
  console.log(`[worker] ativo — fechamento automático a cada ${Math.round(config.AUTO_SETTLE_INTERVAL / 1000)}s`);
}
function stop() { if (timer) clearInterval(timer); timer = null; }

module.exports = { start, stop, autoSettle, broadcastLive };
