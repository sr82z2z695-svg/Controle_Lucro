'use strict';
/**
 * Motor de probabilidade.
 *
 * Duas fontes de informação são combinadas:
 *  1. MERCADO  -> probabilidade implícita nas odds (removendo a margem da casa).
 *  2. MODELO   -> distribuição de Poisson a partir de força de ataque/defesa
 *                 (ou, na ausência de estatísticas, ajustada sobre as próprias odds).
 *
 * A partir dos lambdas (gols esperados) derivamos TODOS os mercados:
 * 1X2, Dupla Chance, Over/Under (0.5 a 5.5), Ambas Marcam, etc.
 */

const MAX_GOALS = 12;

const fact = (() => {
  const f = [1];
  for (let i = 1; i <= MAX_GOALS + 2; i++) f[i] = f[i - 1] * i;
  return f;
})();

function poissonPmf(k, lambda) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return (Math.exp(-lambda) * Math.pow(lambda, k)) / fact[k];
}

function pmfVector(lambda) {
  const v = new Array(MAX_GOALS + 1);
  for (let k = 0; k <= MAX_GOALS; k++) v[k] = poissonPmf(k, lambda);
  return v;
}

/** Matriz de placares (linha = gols do mandante, coluna = gols do visitante). */
function scoreMatrix(lh, la) {
  const vh = pmfVector(lh);
  const va = pmfVector(la);
  const m = [];
  for (let i = 0; i <= MAX_GOALS; i++) {
    const row = new Array(MAX_GOALS + 1);
    for (let j = 0; j <= MAX_GOALS; j++) row[j] = vh[i] * va[j];
    m.push(row);
  }
  return m;
}

const LINES = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5];

/** Probabilidades de todos os mercados derivadas dos lambdas (otimizado). */
function probabilitiesFromLambdas(lh, la) {
  const vh = pmfVector(lh);
  const va = pmfVector(la);
  let home = 0, draw = 0, away = 0, btts = 0;
  // distribuição do total de gols (0 .. 2*MAX_GOALS)
  const totalDist = new Array(2 * MAX_GOALS + 1).fill(0);

  for (let i = 0; i <= MAX_GOALS; i++) {
    const pi = vh[i];
    if (pi === 0) continue;
    for (let j = 0; j <= MAX_GOALS; j++) {
      const p = pi * va[j];
      if (p === 0) continue;
      if (i > j) home += p;
      else if (i === j) draw += p;
      else away += p;
      if (i > 0 && j > 0) btts += p;
      totalDist[i + j] += p;
    }
  }

  // acumulada de cima para baixo: over[l] = P(total > l)
  const over = {};
  const under = {};
  for (const l of LINES) {
    let acc = 0;
    for (let t = 2 * MAX_GOALS; t >= 0; t--) {
      if (t > l) acc += totalDist[t];
    }
    over[l] = acc;
    under[l] = 1 - acc;
  }

  return {
    lambdas: { home: lh, away: la },
    home, draw, away,
    doubleChance: {
      '1X': home + draw,
      'X2': draw + away,
      '12': home + away,
    },
    over, under,
    bttsYes: btts,
    bttsNo: 1 - btts,
    over15: over[1.5], over25: over[2.5], over35: over[3.5],
    under25: under[2.5], under35: under[3.5],
  };
}

/** Remove a margem (overround) das odds proporcionais. */
function removeMargin(odds) {
  const valid = odds.filter((o) => o && o > 1);
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, o) => acc + 1 / o, 0);
  if (sum <= 0) return null;
  return valid.map((o) => 1 / o / sum);
}

/**
 * Grade de (lh, la) com as probabilidades 1X2 pré-calculadas uma única vez.
 * Isso transforma o ajuste de lambdas em uma simples varredura — o modelo é
 * chamado dezenas de vezes por requisição e precisa ser rápido.
 */
let GRID = null;
function grid() {
  if (GRID) return GRID;
  const arr = [];
  for (let lh = 0.2; lh <= 4.65; lh += 0.1) {
    for (let la = 0.2; la <= 4.65; la += 0.1) {
      const p = probabilitiesFromLambdas(lh, la);
      arr.push({ lh: +lh.toFixed(2), la: +la.toFixed(2), home: p.home, draw: p.draw, away: p.away });
    }
  }
  GRID = arr;
  return GRID;
}

/** Encontra (lh, la) cujo 1X2 mais se aproxima das probabilidades-alvo. */
function fitLambdas(targetHome, targetDraw, targetAway) {
  const g = grid();
  let best = { lh: 1.4, la: 1.1, e: Infinity };
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    const e1 = c.home - targetHome, e2 = c.draw - targetDraw, e3 = c.away - targetAway;
    const e = e1 * e1 + e2 * e2 + e3 * e3;
    if (e < best.e) best = { lh: c.lh, la: c.la, e };
  }
  // refinamento local
  const err = (lh, la) => {
    const p = probabilitiesFromLambdas(lh, la);
    const e1 = p.home - targetHome, e2 = p.draw - targetDraw, e3 = p.away - targetAway;
    return e1 * e1 + e2 * e2 + e3 * e3;
  };
  for (let lh = Math.max(0.15, best.lh - 0.12); lh <= best.lh + 0.12; lh += 0.03) {
    for (let la = Math.max(0.15, best.la - 0.12); la <= best.la + 0.12; la += 0.03) {
      const e = err(lh, la);
      if (e < best.e) best = { lh: +lh.toFixed(3), la: +la.toFixed(3), e };
    }
  }
  return { lh: best.lh, la: best.la };
}

/**
 * Estima lambdas a partir de estatísticas reais (método ataque x defesa).
 * stats: {
 *   home: { gf_home, ga_home, gp_home, gf, ga, gp, xg, xga },
 *   away: { gf_away, ga_away, gp_away, gf, ga, gp, xg, xga },
 *   league:{ avg_goals_home, avg_goals_away }
 * }
 */
function lambdasFromStats(stats) {
  if (!stats || !stats.home || !stats.away) return null;
  const L = stats.league || {};
  const avgHome = L.avg_goals_home || 1.45;
  const avgAway = L.avg_goals_away || 1.15;

  const gp = (x) => (x && x > 0 ? x : 1);
  const hg = stats.home.gp_home || stats.home.gp || 10;
  const ag = stats.away.gp_away || stats.away.gp || 10;

  // Usa xG quando disponível, senão gols marcados/sofridos por jogo.
  const hFor = (stats.home.xg != null && stats.home.gp_home)
    ? stats.home.xg / gp(stats.home.gp_home)
    : (stats.home.gf_home != null ? stats.home.gf_home / gp(hg) : null);
  const hAgainst = (stats.home.xga != null && stats.home.gp_home)
    ? stats.home.xga / gp(stats.home.gp_home)
    : (stats.home.ga_home != null ? stats.home.ga_home / gp(hg) : null);
  const aFor = (stats.away.xg != null && stats.away.gp_away)
    ? stats.away.xg / gp(stats.away.gp_away)
    : (stats.away.gf_away != null ? stats.away.gf_away / gp(ag) : null);
  const aAgainst = (stats.away.xga != null && stats.away.gp_away)
    ? stats.away.xga / gp(stats.away.gp_away)
    : (stats.away.ga_away != null ? stats.away.ga_away / gp(ag) : null);

  if ([hFor, hAgainst, aFor, aAgainst].some((v) => v == null || !isFinite(v))) return null;

  const homeAttack = hFor / avgHome;
  const homeDefense = hAgainst / avgAway;
  const awayAttack = aFor / avgAway;
  const awayDefense = aAgainst / avgHome;

  // Regressão à média: 75% do sinal observado + 25% neutro (evita extremos em amostras pequenas)
  const shrink = (v) => 0.75 * v + 0.25 * 1;
  let lh = shrink(homeAttack) * shrink(awayDefense) * avgHome;
  let la = shrink(awayAttack) * shrink(homeDefense) * avgAway;

  // Ajustes de forma (sequência de resultados) e H2H, quando fornecidos
  if (stats.home.formFactor) lh *= stats.home.formFactor;
  if (stats.away.formFactor) la *= stats.away.formFactor;

  lh = Math.min(5, Math.max(0.2, lh));
  la = Math.min(5, Math.max(0.2, la));
  return { lh, la };
}

/**
 * Constrói o cenário probabilístico completo de uma partida.
 * @param {object} input
 * @param {object} input.odds   { home, draw, away } (odds decimais do mercado)
 * @param {object} input.stats  estatísticas opcionais no formato de lambdasFromStats
 * @param {number} input.modelWeight  peso do modelo estatístico (0..1)
 */
function analyze({ odds, stats, modelWeight }) {
  const marketOdds = [odds?.home, odds?.draw, odds?.away].map((o) => Number(o) || 0);
  const noMargin = removeMargin(marketOdds);
  const marketProbs = noMargin
    ? { home: noMargin[0], draw: noMargin[1], away: noMargin[2] }
    : null;

  let statsLambdas = lambdasFromStats(stats);
  let source = 'stats';

  if (!statsLambdas) {
    if (marketProbs) {
      const fit = fitLambdas(marketProbs.home, marketProbs.draw, marketProbs.away);
      statsLambdas = { lh: fit.lh, la: fit.la };
      source = 'odds';
    } else {
      statsLambdas = { lh: 1.4, la: 1.1 };
      source = 'baseline';
    }
  }

  const modelProbs = probabilitiesFromLambdas(statsLambdas.lh, statsLambdas.la);

  // Combina modelo com mercado (ancoragem): o mercado é muito eficiente, então
  // o peso do modelo só é alto quando há estatísticas reais por trás dele.
  let w = modelWeight != null ? modelWeight : (source === 'stats' ? 0.55 : 0.15);
  w = Math.min(1, Math.max(0, w));
  let final = modelProbs;
  if (marketProbs) {
    const mix = (a, b) => w * a + (1 - w) * b;
    final = {
      ...modelProbs,
      home: mix(modelProbs.home, marketProbs.home),
      draw: mix(modelProbs.draw, marketProbs.draw),
      away: mix(modelProbs.away, marketProbs.away),
      source,
      weight: w,
    };
    final.doubleChance = {
      '1X': final.home + final.draw,
      'X2': final.draw + final.away,
      '12': final.home + final.away,
    };
  }
  const norm = final.home + final.draw + final.away || 1;
  final.home /= norm; final.draw /= norm; final.away /= norm;
  final.source = source;
  final.marketProbs = marketProbs;
  final.modelProbs = { home: modelProbs.home, draw: modelProbs.draw, away: modelProbs.away };
  return final;
}

/* ------------------- Indicadores de valor ------------------- */

const ev = (prob, odd) => prob * odd - 1;
const fairOdd = (prob) => (prob > 0 ? 1 / prob : 0);

/** Critério de Kelly completo: f* = (p*b - q) / b  onde b = odd - 1 */
function kellyFraction(prob, odd) {
  if (!prob || odd <= 1) return 0;
  const b = odd - 1;
  const f = (prob * b - (1 - prob)) / b;
  return Math.max(0, f);
}
/** Kelly fracionado (mais conservador). */
function kellyStake({ prob, odd, bankroll, fraction = 0.25, cap = 0.05 }) {
  const f = kellyFraction(prob, odd) * (fraction || 0.25);
  const capped = Math.min(f, cap); // nunca mais de 5% da banca por padrão
  return Math.max(0, (bankroll || 0) * capped);
}

/** Converte seleção textual + linha em probabilidade usando o modelo. */
function probForSelection(analysis, selection, line) {
  const s = String(selection || '').trim().toLowerCase();
  const norm = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const sel = norm(s);

  if (sel.includes('casa') || sel === 'home' || sel === '1' || sel.includes('mandante')) return analysis.home;
  if (sel.includes('empate') || sel === 'draw' || sel === 'x') return analysis.draw;
  if (sel.includes('fora') || sel === 'away' || sel === '2' || sel.includes('visitante')) return analysis.away;
  if (sel === '1x') return analysis.doubleChance['1X'];
  if (sel === 'x2') return analysis.doubleChance['X2'];
  if (sel === '12') return analysis.doubleChance['12'];

  const lineNum = Number(line);
  if (sel.startsWith('over') || sel.startsWith('mais de') || sel.startsWith('acima')) {
    const l = lineNum || 2.5;
    return analysis.over[l] != null ? analysis.over[l] : null;
  }
  if (sel.startsWith('under') || sel.startsWith('menos de') || sel.startsWith('abaixo')) {
    const l = lineNum || 2.5;
    return analysis.under[l] != null ? analysis.under[l] : null;
  }
  if (sel.includes('ambas marcam') || sel.includes('btts')) {
    if (sel.includes('nao') || sel.includes('não') || sel.includes('no')) return analysis.bttsNo;
    return analysis.bttsYes;
  }
  return null;
}

module.exports = {
  poissonPmf, scoreMatrix, probabilitiesFromLambdas, removeMargin, fitLambdas,
  lambdasFromStats, analyze, ev, fairOdd, kellyFraction, kellyStake, probForSelection,
};
