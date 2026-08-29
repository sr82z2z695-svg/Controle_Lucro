'use strict';
/**
 * Geração de oportunidades (value bets) e bilhetes sugeridos.
 *
 * O valor esperado (EV) de uma aposta é: EV = probabilidade_do_modelo × odd − 1.
 * EV > 0 significa que, no longo prazo, a entrada tende a ser lucrativa.
 */
const { analyze, ev, fairOdd } = require('./probability');

const MARKET_LABEL = {
  home: 'Vitória do mandante',
  draw: 'Empate',
  away: 'Vitória do visitante',
  over: 'Over {line} gols',
  under: 'Under {line} gols',
  bttsYes: 'Ambas marcam — Sim',
  bttsNo: 'Ambas marcam — Não',
};

function labelFor(key, line) {
  return (MARKET_LABEL[key] || key).replace('{line}', line ?? '2.5');
}

/**
 * Monta a lista de seleções candidatas (uma entrada por mercado) para cada jogo.
 */
function buildCandidates(matches, analysisById) {
  const candidates = [];
  for (const m of matches || []) {
    if (!m.odds || !(m.odds.home || m.odds.away)) continue;
    if (m.status === 'FT' || m.status === 'CANC' || m.status === 'POST') continue;

    // reaproveita a análise já calculada na rota (quando disponível)
    const analysis = (analysisById && analysisById[m.id]) || analyze({ odds: m.odds });
    const push = (key, odd, prob, line, market, selection) => {
      if (!odd || odd <= 1 || !prob || prob <= 0) return;
      candidates.push({
        matchId: m.id,
        provider: m.provider,
        providerId: m.providerId,
        league: m.league,
        country: m.country,
        start: m.start,
        home: m.home.name,
        away: m.away.name,
        key, market, selection, line,
        odd,
        prob,
        fairOdd: fairOdd(prob),
        ev: ev(prob, odd),
        label: labelFor(key, line),
        analysisSource: analysis.source,
      });
    };

    if (m.odds.home) push('home', m.odds.home, analysis.home, null, '1X2', 'Casa');
    if (m.odds.draw) push('draw', m.odds.draw, analysis.draw, null, '1X2', 'Empate');
    if (m.odds.away) push('away', m.odds.away, analysis.away, null, '1X2', 'Fora');

    const ex = m.extra || {};
    if (ex.over25?.over) push('over', ex.over25.over, analysis.over25, 2.5, 'Over/Under gols', 'Over 2.5');
    if (ex.over25?.under) push('under', ex.over25.under, analysis.under25, 2.5, 'Over/Under gols', 'Under 2.5');
    if (ex.btts?.yes) push('bttsYes', ex.btts.yes, analysis.bttsYes, null, 'Ambas as equipes marcam', 'Sim');
    if (ex.btts?.no) push('bttsNo', ex.btts.no, analysis.bttsNo, null, 'Ambas as equipes marcam', 'Não');
  }
  return candidates;
}

/** Melhores oportunidades individuais (value bets). */
function valueBets(candidates, { minEv = 0.02, minProb = 0.12, limit = 12 } = {}) {
  return candidates
    .filter((c) => c.ev >= minEv && c.prob >= minProb)
    .sort((a, b) => b.ev - a.ev)
    .slice(0, limit);
}

/** Combinações (bilhetes) de 2 a 4 seleções de partidas diferentes. */
function tickets(candidates, { count = 4 } = {}) {
  // uma seleção por partida (a de maior EV dentro da partida)
  const byMatch = new Map();
  for (const c of [...candidates].sort((a, b) => b.ev - a.ev)) {
    if (!byMatch.has(c.matchId)) byMatch.set(c.matchId, c);
  }
  // pool = mais prováveis + melhor EV (união), para mesclar segurança e valor
  const seen = new Set();
  let pool = [
    ...[...byMatch.values()].sort((a, b) => b.prob - a.prob).slice(0, 14),
    ...[...byMatch.values()].sort((a, b) => b.ev - a.ev).slice(0, 10),
  ].filter((c) => (seen.has(c.matchId + c.key) ? false : seen.add(c.matchId + c.key)));

  // garante diversidade: no máximo 3 seleções por liga
  const perLeague = new Map();
  pool = pool.filter((c) => {
    const n = perLeague.get(c.league) || 0;
    if (n >= 3) return false;
    perLeague.set(c.league, n + 1);
    return true;
  });

  const top = pool.slice(0, 16);
  const profiles = [
    { name: 'Conservador', legs: 2, minProb: 0.28, minOdd: 1.5, maxOdd: 5 },
    { name: 'Equilibrado', legs: 3, minProb: 0.14, minOdd: 2.5, maxOdd: 9 },
    { name: 'Arrojado', legs: 4, minProb: 0.07, minOdd: 6.0, maxOdd: 40 },
    { name: 'Odd alta', legs: 3, minProb: 0.05, minOdd: 10.0, maxOdd: 400 },
  ];

  const combos = (arr, k) => {
    const out = [];
    const rec = (start, acc) => {
      if (acc.length === k) { out.push([...acc]); return; }
      for (let i = start; i < arr.length; i++) { acc.push(arr[i]); rec(i + 1, acc); acc.pop(); }
    };
    rec(0, []);
    return out;
  };

  const results = [];
  const usedSignatures = new Set();

  for (const p of profiles) {
    if (top.length < p.legs) continue;
    let best = null;
    for (const combo of combos(top, p.legs)) {
      const signature = combo.map((c) => c.matchId + ':' + c.key).sort().join('|');
      if (usedSignatures.has(signature)) continue;
      const combinedProb = combo.reduce((acc, c) => acc * c.prob, 1);
      const combinedOdd = combo.reduce((acc, c) => acc * c.odd, 1);
      if (combinedProb < p.minProb || combinedOdd < p.minOdd) continue;
      if (p.maxOdd && combinedOdd > p.maxOdd) continue;
      const evv = combinedProb * combinedOdd - 1;
      // pontuação: prioriza EV, com bônus para probabilidade alta
      const score = evv + combinedProb * 0.35;
      if (!best || score > best.score) best = { combo, signature, combinedProb, combinedOdd, ev: evv, score };
    }
    if (best) {
      usedSignatures.add(best.signature);
      results.push({
        name: `Bilhete ${p.name}`,
        legs: best.combo,
        combinedOdd: +best.combinedOdd.toFixed(2),
        combinedProb: best.combinedProb,
        ev: best.ev,
        stakeSuggestionPct: best.combinedProb > 0.5 ? 2 : best.combinedProb > 0.3 ? 1.5 : 1,
      });
    }
    if (results.length >= count) break;
  }
  return results;
}

module.exports = { buildCandidates, valueBets, tickets };
