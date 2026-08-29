'use strict';
/**
 * Provedor de DEMONSTRAÇÃO.
 *
 * Existe para que o sistema nunca fique "vazio": se todos os provedores reais
 * estiverem indisponíveis (Sofascore bloqueando o IP, ESPN fora do ar, ausência de
 * chave de API etc.), geramos uma grade de jogos plausível, determinística por dia,
 * com placares que evoluem com o tempo, odds coerentes com o modelo e algumas
 * oportunidades de valor. Tudo é rotulado como "dados de demonstração" na interface.
 */

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LEAGUES = [
  { league: 'Brasileirão Série A', country: 'Brasil', logo: '🇧🇷', teams: [
    ['Flamengo', 'Palmeiras'], ['Botafogo', 'Grêmio'], ['São Paulo', 'Corinthians'],
    ['Fluminense', 'Vasco'], ['Cruzeiro', 'Atlético-MG'], ['Internacional', 'Bahia'],
    ['Fortaleza', 'Athletico-PR'], ['Vitória', 'Sport'], ['Santos', 'Bragantino'], ['Juventude', 'Ceará']] },
  { league: 'Brasileirão Série B', country: 'Brasil', logo: '🇧🇷', teams: [
    ['Coritiba', 'Goiás'], ['Chapecoense', 'CRB'], ['Novorizontino', 'Paysandu'], ['Mirassol', 'América-MG']] },
  { league: 'Premier League', country: 'Inglaterra', logo: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', teams: [
    ['Manchester City', 'Arsenal'], ['Liverpool', 'Chelsea'], ['Tottenham', 'Newcastle'],
    ['Aston Villa', 'West Ham'], ['Brighton', 'Everton'], ['Crystal Palace', 'Brentford']] },
  { league: 'LaLiga', country: 'Espanha', logo: '🇪🇸', teams: [
    ['Real Madrid', 'Barcelona'], ['Atlético de Madrid', 'Sevilla'], ['Villarreal', 'Real Betis'],
    ['Athletic Club', 'Real Sociedad'], ['Valencia', 'Girona']] },
  { league: 'Serie A', country: 'Itália', logo: '🇮🇹', teams: [
    ['Inter de Milão', 'Juventus'], ['Milan', 'Napoli'], ['Roma', 'Lazio'],
    ['Atalanta', 'Fiorentina'], ['Bologna', 'Torino']] },
  { league: 'Bundesliga', country: 'Alemanha', logo: '🇩🇪', teams: [
    ['Bayern de Munique', 'Borussia Dortmund'], ['RB Leipzig', 'Bayer Leverkusen'],
    ['Eintracht Frankfurt', 'Werder Bremen'], ['Stuttgart', 'Freiburg']] },
  { league: 'Ligue 1', country: 'França', logo: '🇫🇷', teams: [
    ['Paris Saint-Germain', 'Olympique de Marseille'], ['Monaco', 'Lille'], ['Lyon', 'Nice']] },
  { league: 'UEFA Champions League', country: 'Europa', logo: '🇪🇺', teams: [
    ['Real Madrid', 'Manchester City'], ['Bayern de Munique', 'Inter de Milão'], ['PSG', 'Arsenal']] },
  { league: 'CONMEBOL Libertadores', country: 'América do Sul', logo: '🌎', teams: [
    ['Flamengo', 'River Plate'], ['Palmeiras', 'Boca Juniors'], ['Peñarol', 'Fluminense']] },
  { league: 'Primeira Liga', country: 'Portugal', logo: '🇵🇹', teams: [
    ['Benfica', 'Porto'], ['Sporting', 'Braga'], ['Vitória SC', 'Rio Ave']] },
  { league: 'Eredivisie', country: 'Holanda', logo: '🇳🇱', teams: [
    ['Ajax', 'PSV Eindhoven'], ['Feyenoord', 'AZ Alkmaar']] },
  { league: 'Liga Profissional', country: 'Argentina', logo: '🇦🇷', teams: [
    ['River Plate', 'Racing'], ['Independiente', 'San Lorenzo']] },
];

function strength(name) {
  // força "verdadeira" estável por nome (0.55 .. 1.75)
  const h = hash('s:' + name.toLowerCase());
  return 0.55 + (h % 1000) / 1000 * 1.2;
}

function poissonSample(rand, lambda) {
  let l = Math.exp(-lambda), k = 0, p = 1;
  do { k++; p *= rand(); } while (p > l);
  return k - 1;
}

function buildMatch({ league, home, away, kickoff, dateSeed }) {
  const rnd = mulberry32(hash(`${dateSeed}|${home}|${away}`));
  const sH = strength(home), sA = strength(away);
  const lh = Math.max(0.35, 1.45 * sH / (0.5 * (sH + sA) || 1) * 1.05);
  const la = Math.max(0.3, 1.15 * sA / (0.5 * (sH + sA) || 1) * 0.95);

  // Gols "verdadeiros" com horários definidos (para o placar evoluir com o tempo)
  const goalsFor = (lambda) => {
    const g = poissonSample(rnd, lambda);
    const times = [];
    for (let i = 0; i < g; i++) times.push(Math.min(90, Math.floor(1 + rnd() * 90)));
    return times.sort((a, b) => a - b);
  };
  const homeGoals = goalsFor(lh);
  const awayGoals = goalsFor(la);

  // Odds: derivadas do modelo + ruído e margem da casa
  const margin = 1.045 + rnd() * 0.03;
  const noise = (amt) => 1 + (rnd() - 0.5) * amt;

  // probabilidades 1X2 aproximadas via simulação rápida
  let hw = 0, dw = 0, aw = 0;
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const gh = poissonSample(rnd, lh * noise(0.05));
    const ga = poissonSample(rnd, la * noise(0.05));
    if (gh > ga) hw++; else if (gh === ga) dw++; else aw++;
  }
  let pH = (hw / N) * noise(0.14);
  let pD = (dw / N) * noise(0.14);
  let pA = (aw / N) * noise(0.14);
  const sum = pH + pD + pA;
  pH /= sum; pD /= sum; pA /= sum;
  // aplica margem
  const odds = {
    home: +(1 / pH * margin).toFixed(2),
    draw: +(1 / pD * margin).toFixed(2),
    away: +(1 / pA * margin).toFixed(2),
  };
  const pHat = { home: pH / margin, draw: pD / margin, away: pA / margin };

  // Over/Under 2.5 e BTTS
  let over25 = 0, btts = 0;
  for (let i = 0; i < N; i++) {
    const gh = poissonSample(rnd, lh);
    const ga = poissonSample(rnd, la);
    if (gh + ga > 2.5) over25++;
    if (gh > 0 && ga > 0) btts++;
  }
  const pOver = (over25 / N) * noise(0.1) / margin;
  const pBtts = (btts / N) * noise(0.1) / margin;

  return {
    id: `demo:${dateSeed}:${home}-${away}`.replace(/\s+/g, '_'),
    providerId: `${home}-${away}`.replace(/\s+/g, '_'),
    provider: 'demo',
    league: league.league,
    leagueId: league.league,
    leagueLogo: null,
    country: league.country,
    flag: league.logo,
    start: new Date(kickoff).toISOString(),
    status: 'NS',
    minute: null,
    home: { name: home, short: home, logo: null, score: null },
    away: { name: away, short: away, logo: null, score: null },
    odds,
    extra: {
      over25: { over: +(1 / Math.min(0.97, pOver) * margin).toFixed(2), under: +(1 / Math.max(0.03, 1 - pOver) * margin).toFixed(2) },
      btts: { yes: +(1 / Math.min(0.97, pBtts) * margin).toFixed(2), no: +(1 / Math.max(0.03, 1 - pBtts) * margin).toFixed(2) },
    },
    _true: { lh, la, pHat, pOver, pBtts, homeGoals, awayGoals },
  };
}

/**
 * Gera a grade de jogos do dia, com status/placar coerentes com o horário atual.
 */
function generate(dateStr, now = new Date()) {
  const seed = hash('day:' + dateStr);
  const rnd = mulberry32(seed);
  const matches = [];

  // Lista de confrontos
  const fixtures = [];
  LEAGUES.forEach((league) => {
    const qty = 1 + Math.floor(rnd() * 3);
    league.teams.forEach(([home, away], i) => {
      if (i >= qty) return;
      fixtures.push({ league, home, away });
    });
  });

  // Horários relativos ao momento atual: sempre há partidas já encerradas/em andamento
  // e uma sequência de jogos a começar (independente da hora em que o sistema é aberto).
  const nowSec = Math.floor(now.getTime() / 1000);
  const base = Math.floor((nowSec - 150 * 60) / 1800) * 1800; // 2h30 atrás, arredondado para :00/:30
  fixtures.forEach((fx, i) => {
    const kickoff = new Date((base + i * 30 * 60) * 1000);
    matches.push(buildMatch({ ...fx, kickoff, dateSeed: dateStr }));
  });

  // Atualiza status/placar conforme o horário "agora"
  matches.forEach((m) => {
    const start = new Date(m.start).getTime();
    const elapsedMin = (now.getTime() - start) / 60000;
    if (elapsedMin < 0) {
      m.status = 'NS';
    } else if (elapsedMin >= 0 && elapsedMin <= 105) {
      m.status = elapsedMin > 45 && elapsedMin < 60 ? 'HT' : 'LIVE';
      m.minute = Math.max(1, Math.min(100, Math.round(elapsedMin <= 45 ? elapsedMin : 45 + (elapsedMin - 60))));
      const played = m.status === 'LIVE' ? Math.min(90, Math.round(elapsedMin <= 45 ? elapsedMin : 45 + (elapsedMin - 60))) : 45;
      m.home.score = m._true.homeGoals.filter((t) => t <= played).length;
      m.away.score = m._true.awayGoals.filter((t) => t <= played).length;
    } else {
      m.status = 'FT';
      m.home.score = m._true.homeGoals.length;
      m.away.score = m._true.awayGoals.length;
      m.minute = 90;
    }
  });

  matches.sort((a, b) => {
    const order = { LIVE: 0, HT: 0, NS: 1, FT: 2, POST: 3, CANC: 3 };
    const oa = order[a.status] ?? 1, ob = order[b.status] ?? 1;
    if (oa !== ob) return oa - ob;
    return new Date(a.start) - new Date(b.start);
  });

  return matches;
}

module.exports = {
  name: 'demo',
  label: 'Demonstração',
  fetchAll: async (dateStr) => generate(dateStr),
  generate,
};
