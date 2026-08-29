'use strict';
/**
 * Provedor API-Football (api-sports.io) — requer chave gratuita.
 * Plano free: 100 requisições/dia. Cadastre em https://dashboard.api-football.com
 * Informe a chave em Configurações > Dados esportivos ou em .env (API_FOOTBALL_KEY).
 */
const { httpGet } = require('./http');
const BASE = 'https://v3.football.api-sports.io';

const STATUS = {
  NS: 'NS', TBD: 'NS', '1H': 'LIVE', HT: 'HT', '2H': 'LIVE', ET: 'LIVE',
  P: 'FT', FT: 'FT', AET: 'FT', PEN: 'FT', PST: 'POST', CANC: 'CANC',
  ABD: 'CANC', AWD: 'FT', WO: 'FT', LIVE: 'LIVE', SUSP: 'LIVE', INT: 'LIVE',
};

function normalize(fx) {
  const f = fx.fixture || {};
  const l = fx.league || {};
  const t = fx.teams || {};
  const g = fx.goals || {};
  return {
    id: `apifootball:${f.id}`,
    providerId: String(f.id),
    provider: 'apifootball',
    league: l.name || '',
    leagueId: String(l.id || ''),
    leagueLogo: l.logo || null,
    country: l.country || '',
    start: f.date ? new Date(f.date).toISOString() : null,
    status: STATUS[f.status?.short] || 'NS',
    minute: f.status?.elapsed ?? null,
    home: {
      name: t.home?.name || 'Mandante',
      short: t.home?.name || 'Mandante',
      logo: t.home?.logo || null,
      score: g.home == null ? null : g.home,
    },
    away: {
      name: t.away?.name || 'Visitante',
      short: t.away?.name || 'Visitante',
      logo: t.away?.logo || null,
      score: g.away == null ? null : g.away,
    },
    odds: null,
    extra: null,
    raw: { round: l.round, statusLong: f.status?.long },
  };
}

async function fetchAll(dateStr, apiKey) {
  if (!apiKey) throw new Error('apifootball: chave não configurada');
  const headers = { 'x-apisports-key': apiKey };
  const tz = 'America/Sao_Paulo';

  const [day, live] = await Promise.all([
    httpGet(`${BASE}/fixtures?date=${dateStr}&timezone=${encodeURIComponent(tz)}`, { headers, provider: 'apifootball', timeout: 10000 }).catch(() => ({ response: [] })),
    httpGet(`${BASE}/fixtures?live=all`, { headers, provider: 'apifootball', timeout: 10000 }).catch(() => ({ response: [] })),
  ]);

  const list = [...(day.response || []), ...(live.response || [])].map(normalize);
  const map = new Map();
  list.forEach((m) => map.set(m.id, m));
  const out = [...map.values()];
  if (out.length === 0) throw new Error('apifootball: nenhum evento retornado');
  return out;
}

/** Odds 1X2 + Over/Under + BTTS de um fixture (consome cota de requisições). */
async function fetchOdds(providerId, apiKey) {
  if (!apiKey) return null;
  const headers = { 'x-apisports-key': apiKey };
  try {
    const [m1, m5, m8] = await Promise.all([
      httpGet(`${BASE}/odds?fixture=${providerId}&bet=1`, { headers, timeout: 12000 }).catch(() => null),
      httpGet(`${BASE}/odds?fixture=${providerId}&bet=5`, { headers, timeout: 12000 }).catch(() => null),
      httpGet(`${BASE}/odds?fixture=${providerId}&bet=8`, { headers, timeout: 12000 }).catch(() => null),
    ]);
    const out = { home: null, draw: null, away: null, over25: null, under25: null, bttsYes: null, bttsNo: null };
    const take = (resp, valueName, key) => {
      const bets = resp?.response?.[0]?.bookmakers?.[0]?.bets || [];
      for (const b of bets) {
        const v = (b.values || []).find((x) => String(x.value).toLowerCase().includes(valueName));
        if (v) { out[key] = Number(v.odd); return true; }
      }
      return false;
    };
    if (m1) { take(m1, 'home', 'home'); take(m1, 'draw', 'draw'); take(m1, 'away', 'away'); }
    if (m5) { take(m5, 'over 2.5', 'over25'); take(m5, 'under 2.5', 'under25'); }
    if (m8) { take(m8, 'yes', 'bttsYes'); take(m8, 'no', 'bttsNo'); }
    if (!out.home && !out.away) return null;
    return out;
  } catch {
    return null;
  }
}

module.exports = { fetchAll, fetchOdds, name: 'apifootball', label: 'API-Football' };
