'use strict';
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');

const config = require('./src/config');
const { authRequired, readToken, verifyToken } = require('./src/auth');
const hub = require('./src/hub');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// Cabeçalhos mínimos de segurança
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas tentativas. Aguarde alguns minutos.' },
});

/* ----------------------------- Rotas ----------------------------- */
app.use('/api/auth', authLimiter, require('./src/routes/auth'));
app.use('/api/bets', require('./src/routes/bets'));
app.use('/api/bookmakers', require('./src/routes/bookmakers'));
app.use('/api/transactions', require('./src/routes/transactions'));
app.use('/api/stats', require('./src/routes/stats'));
app.use('/api/live', require('./src/routes/live'));
app.use('/api/settings', require('./src/routes/settings'));

app.get('/api/health', (req, res) => res.json({ ok: true, uptime: process.uptime(), clients: hub.count() }));

/* ------------- Stream em tempo real (Server-Sent Events) ------------- */
app.get('/api/stream', (req, res) => {
  const token = readToken(req);
  const payload = token ? verifyToken(token) : null;
  if (!payload) return res.status(401).json({ error: 'Não autenticado' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 5000\n\n`);
  res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, at: Date.now() })}\n\n`);

  hub.subscribe(payload.uid, res);
  const ping = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* */ }
  }, 25_000);

  req.on('close', () => {
    clearInterval(ping);
    hub.unsubscribe(payload.uid, res);
  });
});

/* --------------------------- Frontend --------------------------- */
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h', index: 'index.html' }));

app.get(/^\/(?!api\/).*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

/* --------------------------- Erros --------------------------- */
app.use((err, req, res, next) => {
  console.error('[erro]', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Erro interno do servidor.' });
});

const server = app.listen(config.PORT, '0.0.0.0', () => {
  console.log(`\n  ✅ BetControl rodando em http://0.0.0.0:${config.PORT}`);
  console.log(`  📦 Banco de dados: ${config.DB_PATH}`);
  console.log(`  ⚽ Provedores: ${config.PROVIDERS.join(' → ')}\n`);
  require('./src/worker').start();
});

['SIGINT', 'SIGTERM'].forEach((sig) => {
  process.on(sig, () => {
    console.log(`\n${sig} recebido, encerrando...`);
    require('./src/worker').stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
});

module.exports = app;
