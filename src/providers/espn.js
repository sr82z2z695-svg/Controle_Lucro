'use strict';
/**
 * Provedor ESPN — API pública, sem chave, com placares ao vivo e odds reais
 * (moneyline 1X2 e Over/Under) fornecidas por casas como a DraftKings.
 *
 * Observação importante: a ESPN bloqueia requisições com headers de navegador
 * vindas de IPs de datacenter. Por isso usamos requisições "plain" aqui.
 * O endpoint também aceita CORS, então o navegador pode consultá-lo diretamente
 * (o frontend usa isso como plano B quando o servidor está bloqueado).
 */
const { httpGet, allSettledValues } = require('./http');

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';

/** Liga -> nome amigável e bandeira */
const LEAGUES = [
  { slug: 'BRA.1', league: 'Brasileirão Série A', country: 'Brasil' },
  { slug: 'BRA.2', league: 'Brasileirão Série B', country: 'Brasil' },
  { slug: 'BRA.3', league: 'Brasileirão Série C', country: 'Brasil' },
  { slug: 'ARG.1', league: 'Liga Profissional', country: 'Argentina' },
  { slug: 'ENG.1', league: 'Premier League', country: 'Inglaterra' },
  { slug: 'ESP.1', league: 'LaLiga', country: 'Espanha' },
  { slug: 'ITA.1', league: 'Serie A', country: 'Itália' },
  { slug: 'GER.1', league: 'Bundesliga', country: 'Alemanha' },
  { slug: 'FRA.1', league: 'Ligue 1', country: 'França' },
  { slug: 'NED.1', league: 'Eredivisie', country: 'Holanda' },
  { slug: 'POR.1', league: 'Primeira Liga', country: 'Portugal' },
  { slug: 'BEL.1', league: 'Jupiler Pro League', country: 'Bélgica' },
  { slug: 'TUR.1', league: 'Süper Lig', country: 'Turquia' },
  { slug: 'SCO.1', league: 'Scottish Premiership', country: 'Escócia' },
  { slug: 'MEX.1', league: 'Liga MX', country: 'México' },
  { slug: 'USA.1', league: 'MLS', country: 'EUA' },
  { slug: 'UEFA.CHAMPIONS', league: 'UEFA Champions League', country: 'Europa' },
  { slug: 'UEFA.EUROPA', league: 'UEFA Europa League', country: 'Europa' },
  { slug: 'UEFA.EUROPA_CONF', league: 'UEFA Conference League', country: 'Europa' },
  { slug: 'CONMEBOL.LIBERTADORES', league: 'CONMEBOL Libertadores', country: 'América do Sul' },
  { slug: 'CONMEBOL.SUDAMERICANA', league: 'CONMEBOL Sudamericana', country: 'América do Sul' },
  { slug: 'FIFA.WORLD', league: 'Copa do Mundo', country: 'Mundo' },
  { slug: 'ENG.FA', league: 'FA Cup', country: 'Inglaterra' },
  { slug: 'ESP.COPA_DEL_REY', league: 'Copa del Rey', country: 'Espanha' },
];

/** Odds americanas (+150 / -195) -> decimais */
function americanToDecimal(v) {
  if (v == null) return null;
  const n = Number(String(v).replace(/[^0-9+\-.]/g, ''));
  if (!isFinite(n) || n === 0) return null;
  const dec = n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
  return +dec.toFixed(3);
}

const ESPN_STATUS = {
  STATUS_SCHEDULED: 'NS', STATUS_IN_PROGRESS: 'LIVE', STATUS_HALFTIME: 'HT',
  STATUS_FULL_TIME: 'FT', STATUS_FINAL: 'FT', STATUS_END_PERIOD: 'LIVE',
  STATUS_POSTPONED: 'POST', STATUS_CANCELED: 'CANC', STATUS_DELAYED: 'POST',
};

/** "2026-27-english-premier-league" -> "English Premier League" */
function leagueFromSlug(slug) {
  if (!slug) return '';
  const s = String(slug).replace(/^\d{4}-\d{2,4}-/, '').replace(/-/g, ' ');
  return s.replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

function parseOdds(oddsArr) {
  const o = oddsArr && oddsArr[0];
  if (!o) return { odds: null, extra: null };

  const ml = o.moneyline || {};
  const home = americanToDecimal(ml.home?.close?.odds ?? ml.home?.open?.odds);
  const away = americanToDecimal(ml.away?.close?.odds ?? ml.away?.open?.odds);
  const draw = americanToDecimal(o.drawOdds?.moneyLine ?? o.drawOdds?.close?.odds);

  const tot = o.total || {};
  const over = americanToDecimal(tot.over?.close?.odds ?? tot.over?.open?.odds);
  const under = americanToDecimal(tot.under?.close?.odds ?? tot.under?.open?.odds);
  const lineNum = parseFloat(String(tot.over?.close?.line || tot.over?.open?.line || '').replace(/[^0-9.]/g, '')) || 2.5;

  const odds = home || away ? { home, draw, away } : null;
  let extra = null;
  if (over && under) {
    if (Math.abs(lineNum - 2.5) < 0.01) extra = { over25: { over, under }, btts: null };
    else extra = { over25: null, btts: null, altTotal: { line: lineNum, over, under } };
  }
  return { odds, extra };
}

function normalize(ev, fallbackLeague) {
  const comp = (ev.competitions && ev.competitions[0]) || {};
  const competitors = comp.competitors || [];
  const home = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};
  const away = competitors.find((c) => c.homeAway === 'away') || competitors[1] || {};
  const statusType = (ev.status && ev.status.type) || {};
  const state = statusType.state;

  let status = ESPN_STATUS[statusType.name] || 'NS';
  if (state === 'post') status = 'FT';
  else if (state === 'in') status = /half|intervalo/i.test(statusType.detail || '') ? 'HT' : 'LIVE';
  else if (state === 'pre') status = 'NS';

  // detalhes como "90'+5'" ou "73'" -> pega apenas o minuto principal
  const minuteRaw = statusType.detail || statusType.shortDetail || '';
  let minute = null;
  if (status === 'LIVE' || status === 'HT') {
    const match = String(minuteRaw).match(/(\d{1,3})/);
    if (match) minute = Math.min(130, parseInt(match[1], 10));
    if (status === 'HT') minute = 45;
  }

  const { odds, extra } = parseOdds(comp.odds || ev.odds);
  const leagueName = ev.league?.name || fallbackLeague?.league || leagueFromSlug(ev.season?.slug);

  const score = (c) => {
    const raw = c?.score?.value ?? c?.score?.displayValue ?? c?.score;
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    return isFinite(n) ? n : null;
  };

  return {
    id: `espn:${ev.id}`,
    providerId: String(ev.id),
    provider: 'espn',
    league: leagueName,
    leagueId: ev.league?.slug || fallbackLeague?.slug || ev.season?.slug || null,
    leagueLogo: ev.league?.logos?.[0]?.href || null,
    country: fallbackLeague?.country || '',
    start: ev.date ? new Date(ev.date).toISOString() : null,
    status,
    minute,
    home: {
      name: home.team?.displayName || home.team?.shortDisplayName || home.team?.name || 'Mandante',
      short: home.team?.shortDisplayName || home.team?.abbreviation || home.team?.name || 'Mandante',
      logo: home.team?.logo || null,
      score: score(home),
    },
    away: {
      name: away.team?.displayName || away.team?.shortDisplayName || away.team?.name || 'Visitante',
      short: away.team?.shortDisplayName || away.team?.abbreviation || away.team?.name || 'Visitante',
      logo: away.team?.logo || null,
      score: score(away),
    },
    odds,
    extra,
    raw: { statusDetail: statusType.detail || statusType.description || '', form: { home: home.form, away: away.form } },
  };
}

async function fetchLeague(slug, dateCompact, meta) {
  const url = dateCompact ? `${BASE}/${slug}/scoreboard?dates=${dateCompact}` : `${BASE}/${slug}/scoreboard`;
  const data = await httpGet(url, { provider: 'espn', plain: true, timeout: 7000 });
  return (data?.events || []).map((ev) => normalize(ev, meta));
}

// Competições ignoradas no agregado (nada relevantes para apostas)
const IGNORE_SLUG = /(ncaa|club-friendly|reserve|youth|u-\d\d|women's-friendly)/i;

async function fetchAll(dateStr) {
  const dateCompact = (dateStr || '').replace(/-/g, '');
  const out = new Map();
  const add = (m) => { if (m && m.id && !out.has(m.id)) out.set(m.id, m); };

  // 1) principais ligas (nomes corretos, odds e cobertura garantida)
  const size = 8;
  for (let i = 0; i < LEAGUES.length; i += size) {
    const chunk = LEAGUES.slice(i, i + size);
    const res = await allSettledValues(chunk.map((l) => fetchLeague(l.slug, dateCompact, l)));
    res.flat().forEach(add);
  }

  // 2) complementa com o agregado do dia (dezenas de ligas em uma requisição)
  try {
    const data = await httpGet(`${BASE}/all/scoreboard${dateCompact ? `?dates=${dateCompact}` : ''}`, {
      provider: 'espn', plain: true, timeout: 8000,
    });
    (data?.events || []).forEach((ev) => {
      const slug = ev.season?.slug || '';
      if (IGNORE_SLUG.test(slug)) return;
      add(normalize(ev, null));
    });
  } catch { /* o agregado é opcional */ }

  const list = [...out.values()];
  if (list.length === 0) throw new Error('espn: nenhum evento retornado');
  return list;
}

module.exports = { fetchAll, LEAGUES, americanToDecimal, name: 'espn', label: 'ESPN' };
