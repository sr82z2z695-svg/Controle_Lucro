'use strict';
const express = require('express');
const db = require('../db');
const { authRequired } = require('../auth');
const { shapeBet } = require('./bets');

const router = express.Router();
router.use(authRequired);

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

router.get('/dashboard', (req, res) => {
  const uid = req.user.id;
  const { from, to } = req.query;

  const dateFilter = (col) => {
    const clauses = [];
    const params = [];
    if (from) { clauses.push(`date(${col}) >= date(?)`); params.push(String(from)); }
    if (to) { clauses.push(`date(${col}) <= date(?)`); params.push(String(to)); }
    return { sql: clauses.length ? ' AND ' + clauses.join(' AND ') : '', params };
  };

  const f = dateFilter('COALESCE(b.event_date, b.created_at)');

  /* ---- Totais ---- */
  const totals = db.prepare(`
    SELECT COUNT(*) AS bets,
      SUM(CASE WHEN status != 'pending' THEN 1 ELSE 0 END) AS settled,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(stake) AS stake_all,
      SUM(CASE WHEN status != 'pending' THEN stake ELSE 0 END) AS stake_settled,
      SUM(CASE WHEN status = 'pending' THEN stake ELSE 0 END) AS stake_pending,
      SUM(return_amount) AS returns,
      SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) AS won,
      SUM(CASE WHEN status = 'lost' THEN 1 ELSE 0 END) AS lost,
      SUM(CASE WHEN status = 'void' THEN 1 ELSE 0 END) AS voided,
      SUM(CASE WHEN status = 'cashout' THEN 1 ELSE 0 END) AS cashouts,
      AVG(CASE WHEN status != 'pending' THEN odd END) AS avg_odd,
      MAX(CASE WHEN status = 'won' THEN stake * odd - stake END) AS best_win
    FROM bets b WHERE b.user_id = ? ${f.sql}
  `).get(uid, ...f.params);

  const stakeSettled = Number(totals.stake_settled) || 0;
  const returns = Number(totals.returns) || 0;
  const netProfit = returns - stakeSettled;
  const roi = stakeSettled > 0 ? netProfit / stakeSettled : 0;
  const decided = (Number(totals.won) || 0) + (Number(totals.lost) || 0);
  const winRate = decided > 0 ? (Number(totals.won) || 0) / decided : 0;

  /* ---- Por casa de apostas ---- */
  const bookmakerRows = db.prepare(`
    SELECT b.bookmaker_id AS id,
           COALESCE(bm.name, 'Sem casa definida') AS name,
           bm.color, bm.accent, bm.initials, bm.logo_url,
           COUNT(*) AS bets,
           SUM(b.stake) AS stake_all,
           SUM(b.return_amount) AS returns,
           SUM(CASE WHEN b.status != 'pending' THEN b.stake ELSE 0 END) AS stake_settled,
           SUM(CASE WHEN b.status = 'pending' THEN b.stake ELSE 0 END) AS stake_pending,
           SUM(CASE WHEN b.status = 'won' THEN 1 ELSE 0 END) AS won,
           SUM(CASE WHEN b.status = 'lost' THEN 1 ELSE 0 END) AS lost,
           SUM(CASE WHEN b.status = 'pending' THEN 1 ELSE 0 END) AS pending
    FROM bets b LEFT JOIN bookmakers bm ON bm.id = b.bookmaker_id
    WHERE b.user_id = ? ${f.sql}
    GROUP BY b.bookmaker_id
  `).all(uid, ...f.params);

  const txRows = db.prepare(`
    SELECT bookmaker_id AS id, type, SUM(amount) AS total
    FROM transactions WHERE user_id = ? GROUP BY bookmaker_id, type
  `).all(uid);

  const txBy = new Map();
  txRows.forEach((t) => {
    const key = t.id || '__none__';
    if (!txBy.has(key)) txBy.set(key, { deposit: 0, withdraw: 0, bonus: 0 });
    txBy.get(key)[t.type] = Number(t.total) || 0;
  });

  const bookmakers = bookmakerRows.map((b) => {
    const tx = txBy.get(b.id || '__none__') || { deposit: 0, withdraw: 0, bonus: 0 };
    const stakeAll = Number(b.stake_all) || 0;
    const ret = Number(b.returns) || 0;
    const settledStake = Number(b.stake_settled) || 0;
    const profit = ret - settledStake;
    return {
      id: b.id,
      name: b.name,
      color: b.color || '#5A647E',
      accent: b.accent || '#FFFFFF',
      initials: b.initials || (b.name || '?').slice(0, 2).toUpperCase(),
      logo_url: b.logo_url || null,
      bets: Number(b.bets) || 0,
      won: Number(b.won) || 0,
      lost: Number(b.lost) || 0,
      pending: Number(b.pending) || 0,
      stake_all: r2(stakeAll),
      stake_settled: r2(settledStake),
      stake_pending: r2(b.stake_pending),
      returns: r2(ret),
      profit: r2(profit),
      roi: settledStake > 0 ? profit / settledStake : 0,
      deposits: r2(tx.deposit),
      withdrawals: r2(tx.withdraw),
      bonus: r2(tx.bonus),
      // saldo na casa: depósitos + bônus − saques − stakes + retornos
      balance: r2((tx.deposit + tx.bonus) - tx.withdraw - stakeAll + ret),
    };
  }).sort((a, b) => b.profit - a.profit);

  const totalBalance = bookmakers.reduce((acc, b) => acc + b.balance, 0);
  const totalDeposits = txRows.filter((t) => t.type === 'deposit').reduce((a, t) => a + (Number(t.total) || 0), 0);
  const totalWithdrawals = txRows.filter((t) => t.type === 'withdraw').reduce((a, t) => a + (Number(t.total) || 0), 0);
  const totalBonus = txRows.filter((t) => t.type === 'bonus').reduce((a, t) => a + (Number(t.total) || 0), 0);

  /* ---- Evolução do lucro (acumulado) ---- */
  const evolutionRows = db.prepare(`
    SELECT COALESCE(b.settled_at, b.created_at) AS d, b.return_amount, b.stake, b.status, b.home, b.away
    FROM bets b WHERE b.user_id = ? AND b.status != 'pending'
    ORDER BY d ASC
  `).all(uid);
  let cum = 0;
  const evolution = evolutionRows.map((r) => {
    cum += (Number(r.return_amount) || 0) - (Number(r.stake) || 0);
    return { date: r.d, profit: r2((Number(r.return_amount) || 0) - (Number(r.stake) || 0)), cumulative: r2(cum), home: r.home, away: r.away };
  });

  /* ---- Por mercado ---- */
  const byMarket = db.prepare(`
    SELECT COALESCE(NULLIF(TRIM(COALESCE(b.market, '')), ''), 'Outros') AS market,
           COUNT(*) AS bets,
           SUM(CASE WHEN b.status != 'pending' THEN b.stake ELSE 0 END) AS stake,
           SUM(b.return_amount) AS returns,
           SUM(CASE WHEN b.status = 'won' THEN 1 ELSE 0 END) AS won,
           SUM(CASE WHEN b.status = 'lost' THEN 1 ELSE 0 END) AS lost
    FROM bets b WHERE b.user_id = ? ${f.sql}
    GROUP BY market ORDER BY stake DESC
  `).all(uid, ...f.params).map((m) => {
    const stake = Number(m.stake) || 0;
    const ret = Number(m.returns) || 0;
    return { market: m.market, bets: m.bets, stake: r2(stake), profit: r2(ret - stake), roi: stake > 0 ? (ret - stake) / stake : 0, won: m.won, lost: m.lost };
  });

  /* ---- Por mês ---- */
  const byMonth = db.prepare(`
    SELECT strftime('%Y-%m', COALESCE(b.event_date, b.created_at)) AS month,
           COUNT(*) AS bets,
           SUM(CASE WHEN b.status != 'pending' THEN b.stake ELSE 0 END) AS stake,
           SUM(b.return_amount) AS returns
    FROM bets b WHERE b.user_id = ?
    GROUP BY month ORDER BY month DESC LIMIT 24
  `).all(uid).map((m) => {
    const stake = Number(m.stake) || 0;
    const ret = Number(m.returns) || 0;
    return { month: m.month, bets: m.bets, stake: r2(stake), profit: r2(ret - stake), roi: stake > 0 ? (ret - stake) / stake : 0 };
  }).reverse();

  /* ---- Por liga ---- */
  const byLeague = db.prepare(`
    SELECT COALESCE(NULLIF(TRIM(COALESCE(b.league, '')), ''), 'Sem liga') AS league,
           COUNT(*) AS bets,
           SUM(CASE WHEN b.status != 'pending' THEN b.stake ELSE 0 END) AS stake,
           SUM(b.return_amount) AS returns
    FROM bets b WHERE b.user_id = ? ${f.sql}
    GROUP BY league ORDER BY stake DESC LIMIT 12
  `).all(uid, ...f.params).map((l) => {
    const stake = Number(l.stake) || 0;
    const ret = Number(l.returns) || 0;
    return { league: l.league, bets: l.bets, stake: r2(stake), profit: r2(ret - stake), roi: stake > 0 ? (ret - stake) / stake : 0 };
  });

  /* ---- Sequência atual ---- */
  const lastSettled = db.prepare(`
    SELECT status FROM bets WHERE user_id = ? AND status IN ('won','lost')
    ORDER BY COALESCE(settled_at, created_at) DESC LIMIT 50
  `).all(uid).map((r) => r.status);
  let streak = 0;
  if (lastSettled.length) {
    const first = lastSettled[0];
    for (const s of lastSettled) { if (s === first) streak++; else break; }
    streak = first === 'won' ? streak : -streak;
  }

  /* ---- Recentes ---- */
  const recent = db.prepare(`
    SELECT b.*, bm.name AS bookmaker_name, bm.color AS bookmaker_color,
           bm.accent AS bookmaker_accent, bm.initials AS bookmaker_initials, bm.logo_url AS bookmaker_logo
    FROM bets b LEFT JOIN bookmakers bm ON bm.id = b.bookmaker_id
    WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 12
  `).all(uid).map(shapeBet);

  const bankroll = Number(req.user.base_bankroll) > 0
    ? Number(req.user.base_bankroll)
    : r2(totalDeposits + totalBonus - totalWithdrawals);

  res.json({
    overview: {
      bets: Number(totals.bets) || 0,
      settled: Number(totals.settled) || 0,
      pending: Number(totals.pending) || 0,
      won: Number(totals.won) || 0,
      lost: Number(totals.lost) || 0,
      voided: Number(totals.voided) || 0,
      cashouts: Number(totals.cashouts) || 0,
      total_invested: r2(stakeSettled),
      pending_stake: r2(totals.stake_pending),
      total_returned: r2(returns),
      net_profit: r2(netProfit),
      roi,
      win_rate: winRate,
      avg_odd: r2(totals.avg_odd),
      best_win: r2(totals.best_win),
      streak,
      bankroll: r2(bankroll),
      balance_in_houses: r2(totalBalance),
      total_deposits: r2(totalDeposits),
      total_withdrawals: r2(totalWithdrawals),
      total_bonus: r2(totalBonus),
    },
    bookmakers,
    evolution,
    byMarket,
    byMonth,
    byLeague,
    recent,
  });
});

module.exports = router;
