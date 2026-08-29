'use strict';
/**
 * Provedor football-data.org — chave gratuita (10 req/min).
 * Plano free cobre várias competições, mas nem todas; não traz odds.
 * Informe a chave em Configurações > Dados esportivos ou .env (FOOTBALL_DATA_KEY).
 */
const { httpGet } = require('./http');
const BASE = 'https://api.football-data.org/v4';

const STATUS = { SCHEDULED: 'NS', TIMED: 'NS', IN_PLAY: 'LIVE', PAUSED: 'HT', FINISHED: 'FT', POSTPONED: 'POST', CANCELED: 'CANC', SUSPENDED: 'LIVE' };

function normalize(m) {
  const ft = m.score?.fullTime || {};
  return {
    id: `footballdata:${m.id}`,
    providerId: String(m.id),
    provider: 'footballdata',
    league: m.competition?.name || '',
    leagueId: m.competition?.code || String(m.competition?.id || ''),
    leagueLogo: m.competition?.emblem || null,
    country: m.competition?.area?.name || '',
    start: m.utcDate ? new Date(m.utcDate).toISOString() : null,
    status: STATUS[m.status] || 'NS',
    minute: m.minute ?? null,
    home: {
      name: m.homeTeam?.shortName || m.homeTeam?.name || 'Mandante',
      short: m.homeTeam?.tla || m.homeTeam?.shortName || 'Mandante',
      logo: m.homeTeam?.crest || null,
      score: ft.home == null ? null : ft.home,
    },
    away: {
      name: m.awayTeam?.shortName || m.awayTeam?.name || 'Visitante',
      short: m.awayTeam?.tla || m.awayTeam?.shortName || 'Visitante',
      logo: m.awayTeam?.crest || null,
      score: ft.away == null ? null : ft.away,
    },
    odds: null,
    extra: null,
    raw: { matchday: m.matchday },
  };
}

async function fetchAll(dateStr, apiKey) {
  if (!apiKey) throw new Error('footballdata: chave não configurada');
  const headers = { 'X-Auth-Token': apiKey };
  const data = await httpGet(`${BASE}/matches?dateFrom=${dateStr}&dateTo=${dateStr}`, {
    headers, provider: 'footballdata', timeout: 10000,
  });
  const list = (data?.matches || []).map(normalize);
  if (list.length === 0) throw new Error('footballdata: nenhum evento retornado');
  return list;
}

module.exports = { fetchAll, name: 'footballdata', label: 'football-data.org' };
