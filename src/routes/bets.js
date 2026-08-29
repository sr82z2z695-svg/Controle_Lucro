'use strict';
const express = require('express');
const db = require('../db');
const { newId, authRequired } = require('../auth');
const { analyze, ev, fairOdd, kellyStake, probForSelection } = require('../services/probability');
const hub = require('../hub');

const router = express.Router();
router.use(authRequired);

const num = (v, d = 0) => {
  const n = Number(String(v ?? '').toString().replace(/\s/g, '').replace(',', '.'));
  return isFinite(n) ? n : d;
};

function bookmakerFor(user, id) {
  if (!id) return null;
  return db.prepare('SELECT * FROM bookmakers WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(id, user.id) || null;
}

function userBankroll(user) {
  if (Number(user.base_bankroll) > 0) return Number(user.base_bankroll);
  const row = db.prepare(`SELECT
      COALESCE((SELECT SUM(amount) FROM transactions WHERE user_id = ? AND type = 'deposit'), 0)
    - COALESCE((SELECT SUM(amount) FROM transactions WHERE user_id = ? AND type = 'withdraw'), 0) AS bal`).get(user.id, user.id);
  return Number(row.bal) || 0;
}

/**
 * Prepara/normaliza o payload da aposta, calculando retorno, lucro previsto,
 * probabilidade, valor esperado (EV) e stake sugerida por Kelly.
 */
function prepareBet(user, body) {
  const legs = Array.isArray(body.legs) ? body.legs.filter(Boolean) : [];
  const isMultiple = Boolean(body.is_multiple) || legs.length > 1;

  let odd = num(body.odd, 0);
  let prob = body.prob == null || body.prob === '' ? null : num(body.prob, 0);
  if (prob != null && prob > 1) prob = prob / 100; // aceita 0-100
  let stake = num(body.stake, 0);
  if (stake < 0) stake = 0;

  let market = body.market || null;
  let selection = body.selection || null;
  let line = body.line == null || body.line === '' ? null : num(body.line, null);

  let cleanedLegs = null;
  if (isMultiple) {
    cleanedLegs = legs.map((l) => {
      const legOdd = num(l.odd, 0) || 1;
      let legProb = l.prob == null || l.prob === '' ? null : num(l.prob, 0);
      if (legProb != null && legProb > 1) legProb = legProb / 100;
      return {
        external_id: l.external_id ? String(l.external_id) : null,
        provider: l.provider || body.provider || null,
        league: l.league || body.league || '',
        home: l.home || '',
        away: l.away || '',
        market: l.market || '',
        selection: l.selection || '',
        line: l.line == null || l.line === '' ? null : num(l.line, null),
        odd: legOdd,
        prob: legProb,
        start: l.start || null,
      };
    });
    if (!odd || odd <= 1) odd = cleanedLegs.reduce((acc, l) => acc * (Number(l.odd) || 1), 1);
    if (prob == null) {
      const withProb = cleanedLegs.filter((l) => l.prob != null);
      prob = withProb.length === cleanedLegs.length
        ? cleanedLegs.reduce((acc, l) => acc * l.prob, 1)
        : null;
    }
    market = 'Múltipla';
    selection = `${cleanedLegs.length} seleções`;
  }

  if (!odd || odd < 1) throw new Error('Informe uma odd válida (maior ou igual a 1).');
  if (stake <= 0) throw new Error('Informe o valor apostado.');

  const bankroll = userBankroll(user);
  const settings = user.settings || {};
  const kelly = prob != null
    ? kellyStake({ prob, odd, bankroll, fraction: num(settings.kelly_fraction, 0.25), cap: num(settings.kelly_cap, 0.05) })
    : null;

  return {
    sport: body.sport || 'Futebol',
    league: body.league || null,
    home: body.home || null,
    away: body.away || null,
    market,
    selection,
    line,
    bookmaker_id: body.bookmaker_id || null,
    stake,
    odd,
    prob: prob == null ? null : Math.min(0.999, Math.max(0.001, prob)),
    fair_odd: prob != null ? fairOdd(prob) : null,
    ev: prob != null ? ev(prob, odd) : null,
    kelly_stake: kelly,
    is_multiple: isMultiple ? 1 : 0,
    legs: cleanedLegs ? JSON.stringify(cleanedLegs) : null,
    event_date: body.event_date || null,
    notes: body.notes || null,
    external_id: body.external_id ? String(body.external_id) : null,
    provider: body.provider || null,
    auto_settle: body.auto_settle == null ? 1 : body.auto_settle ? 1 : 0,
    status: body.status || 'pending',
    user_id: user.id,
  };
}

const SELECT_BET = `
  SELECT b.*, bm.name AS bookmaker_name, bm.color AS bookmaker_color,
         bm.accent AS bookmaker_accent, bm.initials AS bookmaker_initials, bm.logo_url AS bookmaker_logo
  FROM bets b LEFT JOIN bookmakers bm ON bm.id = b.bookmaker_id
`;

function shapeBet(row) {
  if (!row) return row;
  let legs = null;
  try { legs = row.legs ? JSON.parse(row.legs) : null; } catch { legs = null; }
  return {
    ...row,
    legs,
    potential_return: Number(row.stake) * Number(row.odd),
    potential_profit: Number(row.stake) * Number(row.odd) - Number(row.stake),
    bookmaker: row.bookmaker_name
      ? { id: row.bookmaker_id, name: row.bookmaker_name, color: row.bookmaker_color, accent: row.bookmaker_accent, initials: row.bookmaker_initials, logo_url: row.bookmaker_logo }
      : null,
  };
}

/* --------------------------- Listar --------------------------- */
router.get('/', (req, res) => {
  const { status, from, to, q, bookmaker_id, limit } = req.query;
  const where = ['b.user_id = ?'];
  const params = [req.user.id];

  if (status && status !== 'all') {
    const list = String(status).split(',').map((s) => s.trim()).filter(Boolean);
    where.push(`b.status IN (${list.map(() => '?').join(',')})`);
    params.push(...list);
  }
  if (from) { where.push('date(COALESCE(b.event_date, b.created_at)) >= date(?)'); params.push(String(from)); }
  if (to) { where.push('date(COALESCE(b.event_date, b.created_at)) <= date(?)'); params.push(String(to)); }
  if (bookmaker_id) { where.push('b.bookmaker_id = ?'); params.push(bookmaker_id); }
  if (q) {
    where.push('(b.home LIKE ? OR b.away LIKE ? OR b.league LIKE ? OR b.market LIKE ? OR b.selection LIKE ? OR b.notes LIKE ?)');
    const like = `%${String(q).trim()}%`;
    params.push(like, like, like, like, like, like);
  }
  const lim = Math.min(1000, Math.max(1, parseInt(limit || '500', 10) || 500));

  const rows = db.prepare(`${SELECT_BET} WHERE ${where.join(' AND ')}
    ORDER BY COALESCE(b.event_date, b.created_at) DESC, b.created_at DESC LIMIT ?`).all(...params, lim);
  res.json({ bets: rows.map(shapeBet) });
});

/* --------------------------- Criar --------------------------- */
router.post('/', (req, res) => {
  try {
    const data = prepareBet(req.user, req.body || {});
    if (data.bookmaker_id && !bookmakerFor(req.user, data.bookmaker_id)) {
      return res.status(400).json({ error: 'Casa de apostas inválida.' });
    }
    const id = newId('b_');
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO bets (
      id, user_id, created_at, updated_at, event_date, sport, league, home, away, market, selection, line,
      bookmaker_id, stake, odd, prob, fair_odd, ev, kelly_stake, is_multiple, legs, status,
      return_amount, profit, settled_at, notes, external_id, provider, auto_settle, settled_by
    ) VALUES (
      @id, @user_id, @now, @now, @event_date, @sport, @league, @home, @away, @market, @selection, @line,
      @bookmaker_id, @stake, @odd, @prob, @fair_odd, @ev, @kelly_stake, @is_multiple, @legs, @status,
      0, NULL, NULL, @notes, @external_id, @provider, @auto_settle, NULL
    )`).run({ ...data, id, now });

    const row = db.prepare(`${SELECT_BET} WHERE b.id = ?`).get(id);
    hub.publish(req.user.id, 'bets', { action: 'created', bet: shapeBet(row) });
    return res.status(201).json({ bet: shapeBet(row) });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Não foi possível salvar a aposta.' });
  }
});

/* --------------------------- Editar --------------------------- */
router.patch('/:id', (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM bets WHERE id = ? AND user_id = ?').get(id, req.user.id);
  if (!existing) return res.status(404).json({ error: 'Aposta não encontrada.' });

  const body = req.body || {};
  const fields = {};
  const setIf = (key, value) => { if (body[key] !== undefined) fields[key] = value; };

  // Campos simples
  ['league', 'home', 'away', 'market', 'selection', 'notes', 'sport', 'event_date', 'external_id', 'provider']
    .forEach((k) => setIf(k, body[k] == null ? null : String(body[k])));
  if (body.line !== undefined) fields.line = body.line === '' || body.line == null ? null : num(body.line, null);
  if (body.bookmaker_id !== undefined) {
    const bm = bookmakerFor(req.user, body.bookmaker_id);
    if (!bm && body.bookmaker_id) return res.status(400).json({ error: 'Casa de apostas inválida.' });
    fields.bookmaker_id = body.bookmaker_id || null;
  }
  if (body.stake !== undefined) fields.stake = Math.max(0, num(body.stake, existing.stake));
  if (body.odd !== undefined) fields.odd = Math.max(1, num(body.odd, existing.odd));
  if (body.prob !== undefined) {
    let p = body.prob === '' || body.prob == null ? null : num(body.prob, 0);
    if (p != null && p > 1) p = p / 100;
    fields.prob = p == null ? null : Math.min(0.999, Math.max(0.001, p));
  }
  if (body.auto_settle !== undefined) fields.auto_settle = body.auto_settle ? 1 : 0;

  // Recalcula derivados
  const stake = fields.stake ?? existing.stake;
  const odd = fields.odd ?? existing.odd;
  const prob = fields.prob !== undefined ? fields.prob : existing.prob;
  fields.fair_odd = prob != null ? fairOdd(prob) : null;
  fields.ev = prob != null ? ev(prob, odd) : null;
  fields.kelly_stake = prob != null
    ? kellyStake({ prob, odd, bankroll: userBankroll(req.user), fraction: num(req.user.settings.kelly_fraction, 0.25), cap: num(req.user.settings.kelly_cap, 0.05) })
    : null;

  if (body.legs !== undefined) {
    const merged = { ...existing, ...fields, stake, odd };
    const prepared = prepareBet(req.user, { ...body, ...merged, legs: body.legs, is_multiple: existing.is_multiple || (body.legs || []).length > 1 });
    fields.legs = prepared.legs;
    if (body.odd === undefined) fields.odd = prepared.odd;
    if (body.prob === undefined) fields.prob = prepared.prob;
    fields.is_multiple = prepared.is_multiple;
  }

  fields.updated_at = new Date().toISOString();

  // Se o resultado mudou, recalcula retorno
  if (existing.status !== 'pending' && (fields.stake !== undefined || fields.odd !== undefined)) {
    if (existing.status === 'won') fields.return_amount = stake * odd;
    if (existing.status === 'void') fields.return_amount = stake;
    fields.profit = (fields.return_amount ?? existing.return_amount) - stake;
  }

  const keys = Object.keys(fields);
  if (keys.length) {
    const sql = `UPDATE bets SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id AND user_id = @uid`;
    db.prepare(sql).run({ ...fields, id, uid: req.user.id });
  }
  const row = db.prepare(`${SELECT_BET} WHERE b.id = ?`).get(id);
  hub.publish(req.user.id, 'bets', { action: 'updated', bet: shapeBet(row) });
  return res.json({ bet: shapeBet(row) });
});

/* --------------------------- Fechar aposta --------------------------- */
router.post('/:id/settle', (req, res) => {
  const id = req.params.id;
  const bet = db.prepare('SELECT * FROM bets WHERE id = ? AND user_id = ?').get(id, req.user.id);
  if (!bet) return res.status(404).json({ error: 'Aposta não encontrada.' });

  const { status } = req.body || {};
  if (!['won', 'lost', 'void', 'cashout', 'pending'].includes(status)) {
    return res.status(400).json({ error: 'Situação inválida.' });
  }

  const stake = Number(bet.stake) || 0;
  const odd = Number(bet.odd) || 1;
  let returnAmount = 0;
  let settledBy = 'manual';

  if (status === 'pending') {
    returnAmount = 0;
  } else if (status === 'won') {
    const explicit = req.body.return_amount != null ? num(req.body.return_amount, 0) : null;
    returnAmount = explicit != null && explicit > 0 ? explicit : stake * odd;
  } else if (status === 'void') {
    returnAmount = stake;
  } else if (status === 'cashout') {
    returnAmount = num(req.body.return_amount, 0);
    settledBy = 'manual';
  }

  const profit = status === 'pending' ? null : returnAmount - stake;
  const now = new Date().toISOString();

  db.prepare(`UPDATE bets SET status = ?, return_amount = ?, profit = ?, settled_at = ?, settled_by = ?, updated_at = ?
              WHERE id = ? AND user_id = ?`)
    .run(status, returnAmount, profit, status === 'pending' ? null : now, settledBy, now, id, req.user.id);

  const row = db.prepare(`${SELECT_BET} WHERE b.id = ?`).get(id);
  hub.publish(req.user.id, 'bets', { action: 'settled', bet: shapeBet(row) });
  hub.publish(req.user.id, 'toast', {
    type: status === 'won' ? 'success' : status === 'lost' ? 'error' : 'info',
    message: status === 'won' ? `Aposta ganha: +${(returnAmount - stake).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
      : status === 'lost' ? `Aposta perdida: -${stake.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
      : status === 'void' ? 'Aposta anulada — stake devolvida.' : 'Aposta reaberta como pendente.',
  });
  return res.json({ bet: shapeBet(row) });
});

/* --------------------------- Excluir --------------------------- */
router.delete('/:id', (req, res) => {
  const info = db.prepare('DELETE FROM bets WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (!info.changes) return res.status(404).json({ error: 'Aposta não encontrada.' });
  hub.publish(req.user.id, 'bets', { action: 'deleted', id: req.params.id });
  return res.json({ ok: true });
});

/* -------- Probabilidade calculada sob demanda (usada pelo formulário) -------- */
router.post('/probability', (req, res) => {
  const { odds, selection, line, stats } = req.body || {};
  if (!odds || !odds.home) return res.status(400).json({ error: 'Informe as odds do jogo.' });
  const analysis = analyze({ odds, stats });
  const prob = probForSelection(analysis, selection, line);
  return res.json({
    analysis: {
      home: analysis.home, draw: analysis.draw, away: analysis.away,
      over25: analysis.over25, under25: analysis.under25, bttsYes: analysis.bttsYes, bttsNo: analysis.bttsNo,
      doubleChance: analysis.doubleChance,
      lambdas: analysis.lambdas, source: analysis.source,
    },
    probability: prob,
    fair_odd: prob ? fairOdd(prob) : null,
    ev: prob ? ev(prob, Number(req.body.odd || 0)) : null,
  });
});

module.exports = router;
module.exports.userBankroll = userBankroll;
module.exports.shapeBet = shapeBet;
