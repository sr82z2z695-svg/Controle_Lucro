'use strict';
/**
 * Fechamento automático de apostas a partir do placar final.
 * Retorna o lucro por unidade apostada (unit):
 *   unit = (odd - 1)  => WIN  (devolve stake + lucro)
 *   unit = -1         => LOSS (perde a stake)
 *   unit = 0          => VOID (estorno, stake devolvida)
 * Valores fracionários ocorrem em handicaps asiáticos de quarto de gol (0.25 / 0.75).
 */

function norm(t) {
  return String(t || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function side(sel) {
  const s = norm(sel);
  if (s === 'casa' || s === 'home' || s === '1' || s === 'mandante' || s.includes('casa')) return 'home';
  if (s === 'fora' || s === 'away' || s === '2' || s === 'visitante' || s.includes('fora')) return 'away';
  if (s === 'empate' || s === 'draw' || s === 'x') return 'draw';
  return null;
}

function asianHandicap(home, away, line, sel, odd) {
  const L = Number(line) || 0;
  const isQuarter = Math.abs(((L * 4) % 2)) === 1;
  const parts = isQuarter ? [L - 0.25, L + 0.25] : [L];
  let unit = 0;
  for (const p of parts) {
    const diff = sel === 'home' ? (home + p) - away : (away + p) - home;
    if (diff > 0) unit += (odd - 1) / parts.length;
    else if (diff === 0) unit += 0;
    else unit -= 1 / parts.length;
  }
  return unit;
}

/**
 * @param {object} sel   { market, selection, line, odd }
 * @param {number} home  gols do mandante
 * @param {number} away  gols do visitante
 * @returns {number|null} unit (lucro por unidade) ou null se não for possível avaliar
 */
function evaluateUnit({ market, selection, line, odd }, home, away) {
  if (home == null || away == null) return null;
  const m = norm(market);
  const sel = norm(selection);
  const L = Number(line);
  const total = home + away;

  // --- 1X2 / Vencedor da partida ---
  if (m.includes('1x2') || m.includes('vencedor') || m.includes('resultado') || m.includes('moneyline') || m.includes('match winner')) {
    const s = side(sel);
    if (!s) return null;
    const winner = home > away ? 'home' : home < away ? 'away' : 'draw';
    return s === winner ? odd - 1 : -1;
  }

  // --- Dupla chance ---
  if (m.includes('dupla')) {
    const s = norm(sel).toUpperCase().replace(/\s/g, '');
    const winner = home > away ? 'home' : home < away ? 'away' : 'draw';
    if (s === '1X') return winner === 'home' || winner === 'draw' ? odd - 1 : -1;
    if (s === 'X2') return winner === 'away' || winner === 'draw' ? odd - 1 : -1;
    if (s === '12') return winner === 'home' || winner === 'away' ? odd - 1 : -1;
    return null;
  }

  // --- Over / Under (total de gols) ---
  if (m.includes('over') || m.includes('under') || m.includes('total de gols') || m.includes('mais de') || m.includes('menos de')) {
    const over = sel.startsWith('over') || sel.includes('mais de') || sel.includes('acima') || sel.includes('mais');
    const lineNum = isFinite(L) && L > 0 ? L : 2.5;
    if (total > lineNum) return over ? odd - 1 : -1;
    if (total < lineNum) return over ? -1 : odd - 1;
    return 0; // empate exato na linha => estorno
  }

  // --- Ambas as equipes marcam ---
  if (m.includes('ambas') || m.includes('btts') || m.includes('both teams')) {
    const yes = !(sel.includes('nao') || sel.includes('no') || sel.includes('não'));
    const both = home > 0 && away > 0;
    return (yes ? both : !both) ? odd - 1 : -1;
  }

  // --- Handicap asiático ---
  if (m.includes('handicap') && (m.includes('asiatico') || m.includes('asiático') || (isFinite(L) && Math.abs(L * 2) % 2 === 1))) {
    const s = side(sel);
    if (!s || s === 'draw') return null;
    return asianHandicap(home, away, L || 0, s, odd);
  }

  // --- Handicap europeu ---
  if (m.includes('handicap')) {
    const s = side(sel);
    if (!s) return null;
    const lineNum = isFinite(L) ? L : 0;
    const adjHome = home + lineNum;
    if (s === 'home') return adjHome > away ? odd - 1 : -1;
    if (s === 'away') return away > adjHome ? odd - 1 : -1;
    if (s === 'draw') return adjHome === away ? odd - 1 : -1;
    return null;
  }

  return null;
}

/** Avalia uma aposta (simples ou múltipla) contra o conjunto de resultados. */
function evaluateBet(bet, resultsByProviderId) {
  const odd = Number(bet.odd) || 1;
  const stake = Number(bet.stake) || 0;

  if (bet.is_multiple) {
    let legs;
    try { legs = JSON.parse(bet.legs || '[]'); } catch { legs = []; }
    if (!legs.length) return null;

    let combinedUnit = 1; // multiplica os odd factors
    let anyVoid = false, anyPending = false, anyLost = false;
    let settled = 0;

    for (const leg of legs) {
      const res = resultsByProviderId[String(leg.external_id || leg.eventId || leg.matchId || '')];
      if (!res || res.home == null || res.away == null || res.status !== 'FT') { anyPending = true; continue; }
      const unit = evaluateUnit(
        { market: leg.market, selection: leg.selection, line: leg.line, odd: Number(leg.odd) || 1 },
        res.home, res.away
      );
      if (unit == null) return null;
      settled++;
      if (unit === 0) anyVoid = true;                 // perna anulada => odd vira 1
      else if (unit < 0) { anyLost = true; break; }   // uma perda derruba a múltipla
      else combinedUnit *= (1 + unit);                // (odd da perna)
    }

    if (anyLost) return { outcome: 'lost', unit: -1 };
    if (anyPending && settled === 0) return null;
    if (anyPending) return null; // só fecha quando todas as pernas terminaram
    const finalOdd = anyVoid ? combinedUnit : combinedUnit; // pernas void já viram fator 1
    if (finalOdd <= 0) return { outcome: 'lost', unit: -1 };
    const profit = stake * finalOdd - stake;
    return {
      outcome: profit > 0.0001 ? 'won' : Math.abs(profit) < 0.0001 ? 'void' : 'lost',
      unit: profit / (stake || 1),
      finalOdd,
    };
  }

  const res = resultsByProviderId[String(bet.external_id || '')];
  if (!res || res.home == null || res.away == null || res.status !== 'FT') return null;
  const unit = evaluateUnit({ market: bet.market, selection: bet.selection, line: bet.line, odd }, res.home, res.away);
  if (unit == null) return null;
  if (unit === 0) return { outcome: 'void', unit: 0 };
  return { outcome: unit > 0 ? 'won' : 'lost', unit };
}

module.exports = { evaluateUnit, evaluateBet, asianHandicap, side };
