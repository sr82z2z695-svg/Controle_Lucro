'use strict';
const express = require('express');
const db = require('../db');
const { authRequired } = require('../auth');
const providers = require('../providers');
const { analyze } = require('../services/probability');
const { buildCandidates, valueBets, tickets } = require('../services/opportunities');
const { todayISO } = require('../util');

const router = express.Router();
router.use(authRequired);

function userKeys(user) {
  const s = user.settings || {};
  return {
    API_FOOTBALL_KEY: s.api_football_key || '',
    FOOTBALL_DATA_KEY: s.football_data_key || '',
    THESPORTSDB_KEY: s.thesportsdb_key || '',
  };
}

function withAnalysis(m) {
  const out = { ...m };
  if (m.odds && m.odds.home) {
    const a = analyze({ odds: m.odds });
    out.analysis = {
      home: a.home, draw: a.draw, away: a.away,
      over25: a.over25, under25: a.under25,
      bttsYes: a.bttsYes, bttsNo: a.bttsNo,
      lambdas: a.lambdas, source: a.source,
    };
  }
  return out;
}

router.get('/', async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : todayISO();
  const force = String(req.query.force || '').toLowerCase() === '1';
  try {
    const result = await providers.getMatches(date, userKeys(req.user), force);
    const analysisById = {};
    const matches = result.matches.map((m) => {
      const out = withAnalysis(m);
      if (out.analysis) analysisById[m.id] = out.analysis;
      return out;
    });
    const candidates = buildCandidates(result.matches, analysisById);
    const minEv = Number(req.user.settings?.min_ev ?? 0.02);

    const opportunities = valueBets(candidates, { minEv, minProb: 0.12, limit: 12 });
    const suggestedTickets = tickets(candidates, { count: 4 });

    // Ticker: jogos ao vivo primeiro, depois intervalo e, por fim, os resultados finais
    const TICKER_ORDER = { LIVE: 0, HT: 1, PEN: 2, AET: 2, FT: 3 };
    const ticker = matches
      .filter((m) => ['LIVE', 'HT', 'FT', 'AET', 'PEN'].includes(m.status))
      .map((m) => ({
        id: m.id, provider: m.provider, league: m.league, status: m.status,
        minute: m.minute ?? null,
        home: m.home.name, away: m.away.name,
        homeScore: m.home.score, awayScore: m.away.score,
        start: m.start,
        detail: m.raw?.statusDetail || m.raw?.statusDescription || '',
      }))
      .sort((a, b) => {
        const oa = TICKER_ORDER[a.status] ?? 9, ob = TICKER_ORDER[b.status] ?? 9;
        if (oa !== ob) return oa - ob;
        return new Date(b.start || 0) - new Date(a.start || 0);
      })
      .slice(0, 60);

    // Provedores que o navegador pode tentar diretamente quando o servidor é bloqueado
    const clientFallback = result.demo || result.errors?.espn ? ['espn', 'sofascore'] : [];

    res.json({
      date,
      provider: result.provider,
      providerLabel: result.label,
      demo: !!result.demo,
      fetchedAt: result.fetchedAt,
      errors: result.errors,
      clientFallback,
      matches,
      opportunities,
      tickets: suggestedTickets,
      ticker,
    });
  } catch (err) {
    res.status(502).json({ error: 'Não foi possível carregar os jogos agora.', detail: String(err?.message || err) });
  }
});

router.get('/status', (req, res) => {
  res.json({
    health: providers.getHealth(),
    available: Object.keys(providers.REGISTRY),
    order: require('../config').PROVIDERS,
    keys: {
      apifootball: !!(req.user.settings?.api_football_key || require('../config').API_FOOTBALL_KEY),
      footballdata: !!(req.user.settings?.football_data_key || require('../config').FOOTBALL_DATA_KEY),
    },
  });
});

router.post('/refresh', async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date || '')) ? String(req.body.date) : todayISO();
  try {
    const result = await providers.getMatches(date, userKeys(req.user), true);
    res.json({ ok: true, provider: result.provider, demo: !!result.demo, count: result.matches.length, errors: result.errors });
  } catch (err) {
    res.status(502).json({ error: String(err?.message || err) });
  }
});

/** Odds extras (Over/Under, BTTS) sob demanda. */
router.get('/odds', async (req, res) => {
  const provider = String(req.query.provider || '');
  const id = String(req.query.id || '');
  if (!provider || !id) return res.status(400).json({ error: 'Parâmetros provider e id são obrigatórios.' });
  // Busca o jogo no cache do dia
  const cached = providers.cacheGet(`matches:${todayISO()}`, 10 * 60_000);
  const match = cached?.matches?.find((m) => m.provider === provider && m.providerId === id);
  if (!match) return res.json({ odds: null });
  const odds = await providers.getOdds(match, userKeys(req.user));
  res.json({ odds });
});

module.exports = router;
