'use strict';
/**
 * Provedor Sofascore (endpoint público usado pelo próprio site).
 * Observação: o Sofascore bloqueia requisições originadas em IPs de datacenter (HTTP 403).
 * Quando isso acontece, o sistema cai automaticamente para os próximos provedores da cadeia.
 * Dica: defina SOFASCORE_PROXY_URL para usar um proxy residencial, ou deixe o navegador
 * do usuário buscar os dados (o frontend tenta provedores alternativos client-side).
 */
const { httpGet } = require('./http');

const BASE = 'https://api.sofascore.com/api/v1';
const IMG = 'https://api.sofascore.com/api/v1';

const STATUS_MAP = {
  notstarted: 'NS',
  inprogress: 'LIVE',
  finished: 'FT',
  canceled: 'CANC',
  postponed: 'POST',
  interrupted: 'LIVE',
  penalty: 'FT',
  halftime: 'HT',
};

function teamLogo(id) { return id ? `${IMG}/team/${id}/image` : null; }
function leagueLogo(id) { return id ? `${IMG}/unique-tournament/${id}/image` : null; }

function normalize(ev) {
  const st = ev.status || {};
  const status = STATUS_MAP[st.type] || (st.type === 'finished' ? 'FT' : 'NS');
  const homeScore = ev.homeScore?.current;
  const awayScore = ev.awayScore?.current;
  const tour = ev.tournament || {};
  return {
    id: `sofascore:${ev.id}`,
    providerId: String(ev.id),
    provider: 'sofascore',
    league: tour.name || tour.uniqueTournament?.name || '',
    leagueId: tour.uniqueTournament?.id ? String(tour.uniqueTournament.id) : null,
    leagueLogo: leagueLogo(tour.uniqueTournament?.id),
    country: tour.category?.name || '',
    start: ev.startTimestamp ? new Date(ev.startTimestamp * 1000).toISOString() : null,
    status,
    minute: typeof ev.time?.minute === 'number' ? ev.time.minute : null,
    home: {
      name: ev.homeTeam?.name || ev.homeTeam?.shortName || 'Mandante',
      short: ev.homeTeam?.shortName || ev.homeTeam?.name || 'Mandante',
      logo: teamLogo(ev.homeTeam?.id),
      score: homeScore == null ? null : homeScore,
    },
    away: {
      name: ev.awayTeam?.name || ev.awayTeam?.shortName || 'Visitante',
      short: ev.awayTeam?.shortName || ev.awayTeam?.name || 'Visitante',
      logo: teamLogo(ev.awayTeam?.id),
      score: awayScore == null ? null : awayScore,
    },
    odds: null,
    extra: null,
    raw: { statusDescription: st.description },
  };
}

function dedupe(list) {
  const map = new Map();
  list.forEach((m) => map.set(m.id, m));
  return [...map.values()];
}

async function fetchLive() {
  const data = await httpGet(`${BASE}/sport/football/events/live`, { provider: 'sofascore', timeout: 7000 });
  const events = data?.events || [];
  return events.map(normalize);
}

async function fetchDay(dateStr) {
  const data = await httpGet(`${BASE}/sport/football/scheduled-events/${dateStr}`, { provider: 'sofascore', timeout: 7000 });
  const events = data?.events || [];
  return events.map(normalize);
}

/** Odds 1X2 + mercados extras (quando a API responde). */
async function fetchOdds(providerId) {
  try {
    const data = await httpGet(`${BASE}/event/${providerId}/odds/1/all`, { provider: 'sofascore', timeout: 7000 });
    const markets = data?.markets || [];
    const out = { home: null, draw: null, away: null, over25: null, under25: null, bttsYes: null, bttsNo: null };
    for (const m of markets) {
      const name = String(m?.name || '').toLowerCase();
      const choices = m?.choices || m?.options || [];
      const pick = (label) => {
        const c = choices.find((x) => String(x?.name || x?.label || '').trim().toLowerCase() === label);
        const v = c?.odds?.decimal ?? c?.decimalValue ?? c?.odds ?? c?.value;
        return v ? Number(v) : null;
      };
      if (name.includes('1x2') || name.includes('full time') || name.includes('winner') || name === 'odds') {
        out.home = pick('1') ?? pick('home') ?? out.home;
        out.draw = pick('x') ?? pick('draw') ?? out.draw;
        out.away = pick('2') ?? pick('away') ?? out.away;
      }
      if (name.includes('over/under') || name.includes('total')) {
        out.over25 = pick('over 2.5') ?? out.over25;
        out.under25 = pick('under 2.5') ?? out.under25;
      }
      if (name.includes('both teams')) {
        out.bttsYes = pick('yes') ?? pick('sim') ?? out.bttsYes;
        out.bttsNo = pick('no') ?? pick('não') ?? out.bttsNo;
      }
    }
    if (!out.home && !out.draw && !out.away) return null;
    return out;
  } catch {
    return null;
  }
}

async function fetchAll(dateStr) {
  const problems = [];
  let live = [];
  try { live = await fetchLive(); } catch (e) { problems.push(`live: ${e.message || e}`); }
  let day = [];
  try { day = await fetchDay(dateStr); } catch (e) { problems.push(`dia: ${e.message || e}`); }
  const all = dedupe([...live, ...day]);
  if (all.length === 0) {
    throw new Error(`sofascore: nenhum evento retornado${problems.length ? ` (${problems.join('; ')})` : ''}`);
  }
  return all;
}

module.exports = { fetchAll, fetchLive, fetchDay, fetchOdds, name: 'sofascore', label: 'Sofascore', dedupe };
