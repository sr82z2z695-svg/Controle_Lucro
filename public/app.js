/* ==========================================================================
   BetControl — aplicação
   ========================================================================== */
(() => {
'use strict';

/* ------------------------------- Estado ------------------------------- */
const state = {
  token: localStorage.getItem('bc_token') || '',
  user: null,
  settings: {},
  view: 'dashboard',
  bets: [],
  bookmakers: [],
  transactions: [],
  dashboard: null,
  live: null,
  matches: [],
  betType: 'simple',
  legs: [],
  selectedMatch: null,
  selectedLegMatch: null,
  editingBetId: null,
  tickerHash: '',
  es: null,
  filters: { status: 'all', house: '', q: '', from: '', to: '' },
};

/* ------------------------------- Utils ------------------------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const money = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const moneyPlain = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v, d = 1) => `${((Number(v) || 0) * 100).toFixed(d).replace('.', ',')}%`;
const oddFmt = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');
const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const timeBR = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--');
const dateBR = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '--/--');
const signClass = (v) => (Math.abs(Number(v)) < 0.005 ? 'zero' : Number(v) > 0 ? 'pos' : 'neg');
const plural = (n, one, many) => `${n} ${Math.abs(Number(n)) === 1 ? one : many}`;
const signMoney = (v) => (Number(v) > 0 ? '+' : '') + money(v);

function houseIcon(bm, size = 26) {
  const initials = bm?.initials || (bm?.name || '?').slice(0, 2).toUpperCase();
  const color = bm?.color || '#5A647E';
  if (bm?.logo_url) {
    return `<span class="house-icon" style="width:${size}px;height:${size}px;background:${esc(color)}">
      <img src="${esc(bm.logo_url)}" alt="${esc(bm.name)}" onerror="this.style.display='none'"></span>`;
  }
  return `<span class="house-icon" style="width:${size}px;height:${size}px;background:${esc(color)};font-size:${size > 32 ? 12 : 10}px">${esc(initials)}</span>`;
}
function houseChip(bm) {
  if (!bm) return '<span class="muted">—</span>';
  return `<span class="house">${houseIcon(bm)}<span>${esc(bm.name)}</span></span>`;
}

function toast(message, type = 'info', ms = 4200) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s, transform .3s';
    el.style.opacity = '0';
    el.style.transform = 'translateX(20px)';
    setTimeout(() => el.remove(), 320);
  }, ms);
}

async function api(path, { method = 'GET', body, silent = false } = {}) {
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* vazio */ }
  if (res.status === 401) { logout(true); throw new Error('Sessão expirada'); }
  if (!res.ok) {
    const msg = data?.error || `Erro ${res.status}`;
    if (!silent) toast(msg, 'error');
    throw new Error(msg);
  }
  return data;
}

/* ------------------------------- Autenticação ------------------------------- */
let authMode = 'login';

function setAuthMode(mode) {
  authMode = mode;
  $$('.auth-tab').forEach((t) => t.classList.toggle('active', t.dataset.authTab === mode));
  $('#field-name').style.display = mode === 'register' ? '' : 'none';
  $('#auth-submit').textContent = mode === 'register' ? 'Criar minha conta' : 'Entrar';
  $('#auth-password').setAttribute('autocomplete', mode === 'register' ? 'new-password' : 'current-password');
  $('#auth-error').textContent = '';
}

async function submitAuth(e) {
  e.preventDefault();
  const name = $('#auth-name').value.trim();
  const email = $('#auth-email').value.trim();
  const password = $('#auth-password').value;
  $('#auth-error').textContent = '';
  const btn = $('#auth-submit');
  btn.disabled = true; btn.textContent = 'Aguarde…';
  try {
    const data = await api(authMode === 'register' ? '/api/auth/register' : '/api/auth/login', {
      method: 'POST', body: { name, email, password },
    });
    state.token = data.token;
    localStorage.setItem('bc_token', data.token);
    state.user = data.user;
    state.settings = data.user.settings || {};
    await bootstrap();
  } catch (err) {
    $('#auth-error').textContent = err.message;
  } finally {
    btn.disabled = false;
    setAuthMode(authMode);
  }
}

function logout(showLogin = false) {
  localStorage.removeItem('bc_token');
  state.token = '';
  if (state.es) { state.es.close(); state.es = null; }
  $('#app').classList.add('hidden');
  $('#auth-screen').classList.remove('hidden');
  if (showLogin) toast('Sua sessão expirou. Faça login novamente.', 'info');
}

async function bootstrap() {
  $('#auth-screen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  const me = await api('/api/auth/me');
  state.user = me.user;
  state.settings = me.user.settings || {};
  $('#user-name').textContent = me.user.name;
  $('#user-avatar').textContent = (me.user.name || 'U').slice(0, 1).toUpperCase();

  // carrega os dados próprios primeiro (rápido) e busca os jogos em paralelo,
  // sem travar a renderização do dashboard
  await Promise.all([loadBookmakers(), loadDashboard(), loadBets(), loadTransactions()]);
  applySettingsToUI();
  connectStream();
  renderView();
  loadLive().catch(() => {});
}

/* ------------------------------- Navegação ------------------------------- */
function renderView() {
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${state.view}`));
  $$('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.view === state.view));
  if (state.view === 'dashboard') renderDashboard();
  if (state.view === 'bets') renderBets();
  if (state.view === 'houses') renderHouses();
  if (state.view === 'games') renderGames();
  if (state.view === 'settings') renderSettings();
}

/* ------------------------------- Dashboard ------------------------------- */
function renderDashboard() {
  const d = state.dashboard;
  if (!d) return;
  const o = d.overview;

  $('#topbar-bankroll').textContent = `Banca: ${money(o.bankroll || o.balance_in_houses)}`;

  const kpis = [
    { label: 'Lucro líquido', value: money(o.net_profit), sub: `ROI ${pct(o.roi)} · ${o.settled} fechadas`, cls: signClass(o.net_profit), accent: o.net_profit >= 0 ? 'accent-green' : 'accent-red' },
    { label: 'Total investido', value: money(o.total_invested), sub: `${plural(o.bets, 'aposta registrada', 'apostas registradas')}`, cls: '', accent: '' },
    { label: 'Total retornado', value: money(o.total_returned), sub: `${o.won} ganhas · ${o.lost} perdidas`, cls: '', accent: 'accent-blue' },
    { label: 'Saldo nas casas', value: money(o.balance_in_houses), sub: `Depósitos ${money(o.total_deposits)}`, cls: signClass(o.balance_in_houses), accent: '' },
    { label: 'Em aberto', value: money(o.pending_stake), sub: `${plural(o.pending, 'aposta pendente', 'apostas pendentes')}`, cls: '', accent: '' },
    { label: 'Taxa de acerto', value: pct(o.win_rate), sub: `Odd média ${oddFmt(o.avg_odd)}`, cls: '', accent: '' },
    { label: 'Sequência', value: o.streak > 0 ? `${o.streak} ✅` : o.streak < 0 ? `${Math.abs(o.streak)} ❌` : '—', sub: o.streak > 0 ? 'Vitórias consecutivas' : o.streak < 0 ? 'Derrotas consecutivas' : 'Sem sequência', cls: o.streak > 0 ? 'pos' : o.streak < 0 ? 'neg' : 'zero', accent: '' },
    { label: 'Maior ganho', value: money(o.best_win), sub: 'Melhor aposta fechada', cls: 'pos', accent: '' },
  ];

  $('#kpi-grid').innerHTML = kpis.map((k) => `
    <div class="kpi ${k.accent}">
      <div class="kpi-label">${esc(k.label)}</div>
      <div class="kpi-value ${k.cls}">${esc(k.value)}</div>
      <div class="kpi-sub">${esc(k.sub)}</div>
    </div>`).join('');

  renderEvolutionChart(d.evolution);
  renderHousesChart(d.bookmakers);

  // Tabela por casa
  const tb = $('#table-houses tbody');
  tb.innerHTML = d.bookmakers.length ? d.bookmakers.map((b) => `
    <tr>
      <td>${houseChip(b)}</td>
      <td class="num ${signClass(b.balance)}">${money(b.balance)}</td>
      <td class="num">${money(b.deposits + b.bonus)}</td>
      <td class="num">${money(b.stake_all)}</td>
      <td class="num">${money(b.returns)}</td>
      <td class="num ${signClass(b.profit)}">${signMoney(b.profit)}</td>
      <td class="num ${signClass(b.roi)}">${pct(b.roi)}</td>
      <td class="num">${b.bets}</td>
    </tr>`).join('') : '<tr><td colspan="8" class="empty">Nenhuma aposta registrada ainda.</td></tr>';

  const rows = (rowsData, keyName) => rowsData.length ? rowsData.map((r) => `
    <tr>
      <td>${esc(r[keyName])}</td>
      <td class="num">${r.bets}</td>
      <td class="num">${money(r.stake)}</td>
      <td class="num ${signClass(r.profit)}">${signMoney(r.profit)}</td>
      <td class="num ${signClass(r.roi)}">${pct(r.roi)}</td>
    </tr>`).join('') : `<tr><td colspan="5" class="empty">Sem dados suficientes.</td></tr>`;

  $('#table-markets tbody').innerHTML = rows(d.byMarket, 'market');
  $('#table-leagues tbody').innerHTML = rows(d.byLeague, 'league');

  $('#recent-bets').innerHTML = d.recent.length ? d.recent.map((b) => `
    <div class="recent-row">
      <div class="rr-left">
        <div class="rr-title">${esc(b.home && b.away ? `${b.home} x ${b.away}` : (b.selection || b.market || 'Aposta'))}</div>
        <div class="rr-meta">${esc(b.league || '—')} · ${esc(b.market || '')} ${esc(b.selection || '')} · ${dateBR(b.event_date || b.created_at)}</div>
      </div>
      <div style="text-align:right">
        <div class="${signClass(b.status === 'won' ? b.stake * b.odd - b.stake : b.status === 'lost' ? -b.stake : b.return_amount - b.stake)}" style="font-weight:700">
          ${b.status === 'won' ? signMoney(b.stake * b.odd - b.stake) : b.status === 'lost' ? signMoney(-b.stake) : b.status === 'pending' ? 'Em aberto' : signMoney(b.return_amount - b.stake)}
        </div>
        <div class="rr-meta">${houseChip(b.bookmaker)}</div>
      </div>
    </div>`).join('') : '<div class="empty">Nenhuma aposta ainda. Clique em “+ Nova aposta”.</div>';
}

/* ------------------------------- Gráficos ------------------------------- */
function renderEvolutionChart(evolution) {
  const el = $('#chart-evolution');
  if (!evolution || evolution.length < 1) {
    el.innerHTML = '<div class="chart-empty">Feche algumas apostas<br>para ver a evolução do lucro.</div>';
    return;
  }
  const W = 640, H = 250, pad = { l: 52, r: 16, t: 16, b: 26 };
  const data = evolution.slice(-120);
  const values = data.map((d) => d.cumulative);
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  const span = (max - min) || 1;
  const x = (i) => pad.l + (i / Math.max(1, data.length - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - min) / span) * (H - pad.t - pad.b);

  const line = data.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(d.cumulative).toFixed(1)}`).join(' ');
  const area = `${line} L${x(data.length - 1).toFixed(1)},${y(Math.max(0, min)).toFixed(1)} L${x(0).toFixed(1)},${y(Math.max(0, min)).toFixed(1)} Z`;
  const zeroY = y(0).toFixed(1);
  const last = data[data.length - 1].cumulative;
  const color = last >= 0 ? '#00C46A' : '#FF4D5E';

  const gridVals = [max, min + span / 2, min];
  const grid = gridVals.map((v) => `
    <line x1="${pad.l}" y1="${y(v).toFixed(1)}" x2="${W - pad.r}" y2="${y(v).toFixed(1)}" stroke="#1C2438" stroke-width="1" stroke-dasharray="3 4"/>
    <text x="${pad.l - 8}" y="${(y(v) + 4).toFixed(1)}" fill="#6A7695" font-size="10" text-anchor="end">${moneyShort(v)}</text>`).join('');

  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Evolução do lucro">
      <defs>
        <linearGradient id="gradArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity=".30"/>
          <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${grid}
      <line x1="${pad.l}" y1="${zeroY}" x2="${W - pad.r}" y2="${zeroY}" stroke="#2E3A57" stroke-width="1"/>
      <path d="${area}" fill="url(#gradArea)"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${x(data.length - 1).toFixed(1)}" cy="${y(last).toFixed(1)}" r="4" fill="${color}"/>
      <text x="${W - pad.r}" y="${pad.t + 2}" fill="${color}" font-size="12" font-weight="700" text-anchor="end">${money(last)}</text>
      <text x="${pad.l}" y="${H - 8}" fill="#6A7695" font-size="10">${esc(dateBR(data[0].date))}</text>
      <text x="${W - pad.r}" y="${H - 8}" fill="#6A7695" font-size="10" text-anchor="end">${esc(dateBR(data[data.length - 1].date))}</text>
    </svg>`;
  $('#evolution-subtitle').textContent = `${data.length} apostas fechadas · resultado acumulado ${money(last)}`;
}

function moneyShort(v) {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1).replace('.', ',')}k`;
  return moneyPlain(n);
}

function renderHousesChart(bookmakers) {
  const el = $('#chart-houses');
  const items = (bookmakers || []).filter((b) => Math.abs(b.profit) > 0.004).slice(0, 8);
  if (!items.length) {
    el.innerHTML = '<div class="chart-empty">Feche apostas para ver<br>o lucro por casa.</div>';
    return;
  }
  const W = 640, rowH = 30, pad = { l: 116, r: 74, t: 8, b: 8 };
  const H = Math.max(180, pad.t + pad.b + items.length * rowH);
  const max = Math.max(...items.map((i) => Math.abs(i.profit))) || 1;
  const barW = (v) => (Math.abs(v) / max) * (W - pad.l - pad.r);

  const rows = items.map((b, i) => {
    const y = pad.t + i * rowH;
    const w = barW(b.profit);
    const color = b.profit >= 0 ? '#00C46A' : '#FF4D5E';
    return `
      <text x="${pad.l - 10}" y="${y + 17}" fill="#8B97B4" font-size="11" text-anchor="end">${esc((b.name || '').slice(0, 16))}</text>
      <rect x="${pad.l}" y="${y + 6}" width="${Math.max(2, w).toFixed(1)}" height="14" rx="4" fill="${color}" opacity=".9"/>
      <text x="${(pad.l + w + 8).toFixed(1)}" y="${y + 17}" fill="${color}" font-size="11" font-weight="700">${signMoney(b.profit)}</text>`;
  }).join('');

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Lucro por casa">${rows}</svg>`;
}

/* ------------------------------- Apostas ------------------------------- */
const STATUS_LABEL = { pending: 'Pendente', won: 'Ganha', lost: 'Perdida', void: 'Anulada', cashout: 'Cashout' };
const STATUS_CLASS = { pending: 'badge-pending', won: 'badge-won', lost: 'badge-lost', void: 'badge-void', cashout: 'badge-cashout' };

function renderBets() {
  const tbody = $('#table-bets tbody');
  const bets = filteredBets();
  $('#bets-empty').style.display = bets.length ? 'none' : 'block';
  tbody.innerHTML = bets.map((b) => {
    const retorno = b.stake * b.odd;
    const lucro = b.status === 'won' ? b.stake * b.odd - b.stake
      : b.status === 'lost' ? -b.stake
      : b.status === 'void' ? 0
      : b.status === 'cashout' ? b.return_amount - b.stake : null;
    const multi = b.is_multiple && Array.isArray(b.legs) && b.legs.length;
    return `
    <tr>
      <td>${esc(dateBR(b.event_date || b.created_at))}<div class="tiny muted">${esc(timeBR(b.event_date || b.created_at))}</div></td>
      <td>
        <strong>${esc(b.home && b.away ? `${b.home} x ${b.away}` : (b.selection || 'Aposta avulsa'))}</strong>
        <div class="tiny muted">${esc(b.league || '')}</div>
      </td>
      <td>
        ${esc(b.market || '')} ${b.selection ? `· <strong>${esc(b.selection)}</strong>` : ''} ${b.line != null ? `(${esc(b.line)})` : ''}
        ${multi ? `<div class="tiny muted">${b.legs.map((l) => `${esc(l.home || '')} ${esc(l.selection || '')} @${oddFmt(l.odd)}`).join(' | ')}</div>` : ''}
      </td>
      <td>${houseChip(b.bookmaker)}</td>
      <td class="num">${money(b.stake)}</td>
      <td class="num">${oddFmt(b.odd)}</td>
      <td class="num">${b.prob != null ? pct(b.prob, 0) : '—'}</td>
      <td class="num">${money(retorno)}</td>
      <td class="num ${lucro == null ? 'muted' : signClass(lucro)}">${lucro == null ? '—' : signMoney(lucro)}</td>
      <td><span class="badge ${STATUS_CLASS[b.status]}">${STATUS_LABEL[b.status]}</span>${b.settled_by === 'auto' ? ' <span class="tiny muted">auto</span>' : ''}</td>
      <td>
        <div class="row-actions">
          ${b.status === 'pending' ? `
            <button class="act win" data-act="won" data-id="${b.id}">Ganhou</button>
            <button class="act loss" data-act="lost" data-id="${b.id}">Perdeu</button>
            <button class="act void" data-act="void" data-id="${b.id}">Anular</button>
            <button class="act" data-act="cashout" data-id="${b.id}">Cashout</button>` : `
            <button class="act" data-act="reopen" data-id="${b.id}">Reabrir</button>`}
          <button class="act" data-act="edit" data-id="${b.id}">Editar</button>
          <button class="act danger" data-act="delete" data-id="${b.id}">✕</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function filteredBets() {
  const f = state.filters;
  return state.bets.filter((b) => {
    if (f.status !== 'all' && b.status !== f.status) return false;
    if (f.house && b.bookmaker_id !== f.house) return false;
    if (f.q) {
      const q = f.q.toLowerCase();
      const hay = `${b.home || ''} ${b.away || ''} ${b.league || ''} ${b.market || ''} ${b.selection || ''} ${b.notes || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    const d = (b.event_date || b.created_at || '').slice(0, 10);
    if (f.from && d < f.from) return false;
    if (f.to && d > f.to) return false;
    return true;
  });
}

async function betAction(act, id) {
  const bet = state.bets.find((b) => b.id === id);
  if (!bet) return;
  if (act === 'delete') {
    if (!confirm('Excluir esta aposta? Essa ação não pode ser desfeita.')) return;
    await api(`/api/bets/${id}`, { method: 'DELETE' });
    toast('Aposta excluída.', 'info');
  } else if (act === 'edit') {
    openEditModal(bet);
    return;
  } else if (act === 'cashout') {
    const value = prompt('Valor recebido no cashout (R$):', moneyPlain(bet.stake));
    if (value == null) return;
    await api(`/api/bets/${id}/settle`, { method: 'POST', body: { status: 'cashout', return_amount: Number(String(value).replace(',', '.')) } });
    toast('Cashout registrado.', 'success');
  } else if (act === 'reopen') {
    await api(`/api/bets/${id}/settle`, { method: 'POST', body: { status: 'pending' } });
    toast('Aposta reaberta como pendente.', 'info');
  } else {
    await api(`/api/bets/${id}/settle`, { method: 'POST', body: { status: act } });
    toast(act === 'won' ? 'Green registrado! 🏆' : act === 'lost' ? 'Red registrado.' : 'Aposta anulada.', act === 'won' ? 'success' : act === 'lost' ? 'error' : 'info');
  }
  await refreshAll();
}

/* ------------------------------- Formulário de aposta ------------------------------- */
const SELECTIONS = {
  '1X2': ['Casa', 'Empate', 'Fora'],
  'Dupla chance': ['1X', 'X2', '12'],
  'Over/Under gols': ['Over', 'Under'],
  'Ambas as equipes marcam': ['Sim', 'Não'],
  'Handicap asiático': ['Casa', 'Fora'],
  'Handicap europeu': ['Casa', 'Empate', 'Fora'],
  'Escanteios': ['Over', 'Under'],
  'Cartões': ['Over', 'Under'],
  'Jogador': ['Marca a qualquer momento', 'Over 0.5 finalizações', 'Over 1.5 finalizações'],
  'Outro': [],
};
const LINE_MARKETS = ['Over/Under gols', 'Escanteios', 'Cartões', 'Handicap asiático', 'Handicap europeu'];

function fillSelectionOptions() {
  const market = $('#bet-market').value;
  const sel = $('#bet-selection');
  const opts = SELECTIONS[market] || [];
  $('#field-line').style.display = LINE_MARKETS.includes(market) ? '' : 'none';
  if (market === 'Outro') {
    sel.innerHTML = '<option value="">—</option>';
    let custom = $('#bet-selection-custom');
    if (!custom) {
      custom = document.createElement('input');
      custom.id = 'bet-selection-custom';
      custom.type = 'text';
      custom.placeholder = 'Descreva sua seleção';
      custom.className = '';
      sel.parentNode.appendChild(custom);
    }
    custom.style.display = '';
    sel.style.display = 'none';
  } else {
    const custom = $('#bet-selection-custom');
    if (custom) custom.style.display = 'none';
    sel.style.display = '';
    sel.innerHTML = opts.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
  }
  onSelectionChange();
}

function currentSelectionValue() {
  if ($('#bet-market').value === 'Outro') return $('#bet-selection-custom')?.value || '';
  const sel = $('#bet-selection').value;
  const line = $('#bet-line').value;
  if (LINE_MARKETS.includes($('#bet-market').value) && line) return `${sel} ${line}`;
  return sel;
}

function onSelectionChange() {
  const m = state.selectedMatch;
  if (!m) { updateSummary(); return; }
  const market = $('#bet-market').value;
  const sel = ($('#bet-selection').value || '').toLowerCase();
  const line = Number($('#bet-line').value);
  let odd = null;
  if (m.odds) {
    if (market === '1X2') {
      if (sel === 'casa') odd = m.odds.home;
      else if (sel === 'empate') odd = m.odds.draw;
      else if (sel === 'fora') odd = m.odds.away;
    } else if (market === 'Over/Under gols' && m.extra?.over25) {
      odd = sel === 'over' ? m.extra.over25.over : m.extra.over25.under;
    } else if (market === 'Ambas as equipes marcam' && m.extra?.btts) {
      odd = sel === 'sim' ? m.extra.btts.yes : m.extra.btts.no;
    }
  }
  if (odd && !$('#bet-odd').value) $('#bet-odd').value = odd.toFixed(2);
  updateSummary();
}

function updateSummary() {
  const stake = Number($('#bet-stake').value) || 0;
  const odd = state.betType === 'multiple'
    ? state.legs.reduce((acc, l) => acc * (Number(l.odd) || 1), 1)
    : (Number($('#bet-odd').value) || 0);
  const retorno = stake * odd;
  const lucro = retorno - stake;
  const probInput = Number($('#bet-prob').value);
  const prob = probInput > 0 ? probInput / 100
    : state.betType === 'multiple'
      ? (state.legs.length ? state.legs.reduce((acc, l) => acc * (Number(l.prob) || 0), 1) : null)
      : null;

  const rows = [
    ['Odd total', odd ? oddFmt(odd) : '—', false],
    ['Valor apostado', money(stake), false],
    ['Retorno previsto', money(retorno), false],
    ['Lucro previsto (se ganhar)', money(lucro), true],
  ];
  if (prob != null && prob > 0) {
    rows.push(['Probabilidade do modelo', pct(prob), false]);
    rows.push(['Odd justa', oddFmt(1 / prob), false]);
    rows.push(['Valor esperado (EV)', pct(prob * odd - 1), prob * odd - 1 > 0]);
  }
  $('#bet-summary').innerHTML = rows.map(([k, v, hl]) => `
    <div class="summary-row ${hl ? 'highlight' : ''}">
      <span class="muted">${esc(k)}</span>
      <strong class="${hl ? 'pos' : ''}">${esc(v)}</strong>
    </div>`).join('');

  const kellyBox = $('#kelly-box');
  const bankroll = Number(state.user?.base_bankroll) || Number(state.dashboard?.overview?.bankroll) || 0;
  if (prob != null && odd > 1 && bankroll > 0) {
    const frac = Number(state.settings.kelly_fraction ?? 0.25);
    const cap = Number(state.settings.kelly_cap ?? 0.05);
    const b = odd - 1;
    const f = Math.max(0, (prob * b - (1 - prob)) / b) * frac;
    const suggested = Math.min(bankroll * f, bankroll * cap);
    kellyBox.innerHTML = `
      <div>Com banca de <strong>${money(bankroll)}</strong>, a stake indicada é</div>
      <div style="font-size:20px;font-weight:800;color:var(--primary);margin-top:4px">${money(suggested)}</div>
      <div class="tiny muted" style="margin-top:6px">
        Kelly fracionado (${Math.round(frac * 100)}%), limitado a ${pct(cap, 0)} da banca.
        ${f === 0 ? 'Sem vantagem matemática nesta odd.' : ''}
      </div>`;
  } else {
    kellyBox.textContent = 'Informe odd, probabilidade e banca nas Configurações para ver a sugestão.';
  }
}

function renderLegs() {
  const list = $('#legs-list');
  if (!state.legs.length) {
    list.innerHTML = '<div class="tiny muted">Nenhuma seleção adicionada. Use a busca acima.</div>';
  } else {
    const totalOdd = state.legs.reduce((a, l) => a * (Number(l.odd) || 1), 1);
    const totalProb = state.legs.reduce((a, l) => a * (Number(l.prob) || 0), 1);
    list.innerHTML = `
      <div class="leg-item" style="background:var(--primary-soft);border-color:rgba(0,196,106,.25)">
        <div class="leg-info"><strong>Total: ${oddFmt(totalOdd)}</strong>
        <small>Probabilidade combinada ${totalProb ? pct(totalProb) : '—'} (seleções independentes)</small></div>
      </div>
      ${state.legs.map((l, i) => `
        <div class="leg-item">
          <div class="leg-info">
            <strong>${esc(l.home || '')} x ${esc(l.away || '')}</strong>
            <small>${esc(l.market)} · ${esc(l.selection)} @ ${oddFmt(l.odd)}${l.prob ? ` · prob. ${pct(l.prob, 0)}` : ''}</small>
          </div>
          <button class="act danger" data-leg-remove="${i}">✕</button>
        </div>`).join('')}`;
    $$('[data-leg-remove]', list).forEach((btn) => btn.addEventListener('click', () => {
      state.legs.splice(Number(btn.dataset.legRemove), 1);
      renderLegs(); updateSummary();
    }));
  }
  updateSummary();
}

function fillBookmakerSelect() {
  const sel = $('#bet-bookmaker');
  const current = sel.value;
  sel.innerHTML = `<option value="">Sem casa definida</option>` + state.bookmakers
    .map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  if (current) sel.value = current;
  const fsel = $('#filter-house');
  const fcur = fsel.value;
  fsel.innerHTML = `<option value="">Todas as casas</option>` + state.bookmakers
    .map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  if (fcur) fsel.value = fcur;
}

/* ------------------------------- Jogos do dia ------------------------------- */
async function loadLive(force = false) {
  const date = $('#games-date')?.value || todayISO();
  try {
    const data = await api(`/api/live?date=${date}${force ? '&force=1' : ''}`, { silent: true });
    state.live = data;
    state.matches = data.matches || [];
    updateProviderPill();

    // Plano B: se o servidor caiu em dados de demonstração, o navegador tenta a ESPN direto
    if (data.demo || data.clientFallback?.length) tryClientFetch(date);

    renderGames();
    updateTicker();
  } catch (err) {
    $('#games-subtitle').textContent = 'Não foi possível carregar os jogos agora.';
  }
}

async function tryClientFetch(date) {
  if (state.clientTried) return;
  state.clientTried = true;
  try {
    const compact = date.replace(/-/g, '');
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${compact}`);
    if (!res.ok) return;
    const data = await res.json();
    const events = data.events || [];
    if (!events.length) return;
    const matches = events.map((ev) => {
      const comp = ev.competitions?.[0] || {};
      const home = comp.competitors?.find((c) => c.homeAway === 'home') || {};
      const away = comp.competitors?.find((c) => c.homeAway === 'away') || {};
      const dec = (a) => (Number(a) > 0 ? 1 + Number(a) / 100 : Number(a) < 0 ? 1 + 100 / Math.abs(Number(a)) : null);
      const oddsObj = comp.odds?.[0];
      return {
        id: `espn:${ev.id}`, providerId: String(ev.id), provider: 'espn',
        league: ev.league?.name || comp.league?.name || '', leagueId: ev.league?.slug || '',
        leagueLogo: ev.league?.logos?.[0]?.href || null, country: '',
        start: ev.date, status: ev.status?.type?.state === 'post' ? 'FT' : ev.status?.type?.state === 'in' ? 'LIVE' : 'NS',
        minute: null,
        home: { name: home.team?.displayName || 'Mandante', logo: home.team?.logo || null, score: Number(home.score) || 0 },
        away: { name: away.team?.displayName || 'Visitante', logo: away.team?.logo || null, score: Number(away.score) || 0 },
        odds: oddsObj ? {
          home: dec(oddsObj.homeTeamOdds?.moneyLine?.american),
          draw: dec(oddsObj.drawOdds?.moneyLine?.american),
          away: dec(oddsObj.awayTeamOdds?.moneyLine?.american),
        } : null,
        extra: null,
      };
    }).map((m) => {
      // probabilidade implícita sem margem, calculada no navegador
      if (m.odds && m.odds.home && m.odds.draw && m.odds.away) {
        const s = 1 / m.odds.home + 1 / m.odds.draw + 1 / m.odds.away;
        m.analysis = {
          home: (1 / m.odds.home) / s,
          draw: (1 / m.odds.draw) / s,
          away: (1 / m.odds.away) / s,
          source: 'odds',
        };
      }
      return m;
    });
    state.live = { ...state.live, provider: 'espn', providerLabel: 'ESPN (via navegador)', demo: false, matches };
    state.matches = matches;
    updateProviderPill();
    renderGames();
    updateTicker();
    toast('Dados reais carregados direto do seu navegador (ESPN).', 'success');
  } catch { /* navegador bloqueado também — mantém a demonstração */ }
}

function updateProviderPill() {
  const pill = $('#provider-pill');
  if (!state.live) return;
  if (state.live.demo) {
    pill.className = 'pill demo';
    pill.textContent = '⚠ Demonstração';
    pill.title = 'Fontes ao vivo indisponíveis a partir deste servidor';
  } else {
    pill.className = 'pill ok';
    pill.textContent = `⚽ ${state.live.providerLabel || state.live.provider}`;
  }
  const warn = $('#games-demo-warning');
  if (warn) warn.classList.toggle('hidden', !state.live.demo);
}

function renderGames() {
  if (state.view !== 'games' && $('#view-games').classList.contains('hidden')) return;
  const live = state.live;
  if (!live) return;
  const filter = ($('#games-filter')?.value || '').toLowerCase();
  $('#games-subtitle').textContent = `${live.matches.length} jogos · fonte: ${live.providerLabel}${live.demo ? ' (demonstração)' : ''} · atualizado às ${new Date(live.fetchedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;

  // Oportunidades
  const opps = live.opportunities || [];
  $('#opportunities-sub').textContent = opps.length ? 'Ordenadas por valor esperado' : 'Nenhuma entrada com EV positivo no momento';
  $('#opportunities').innerHTML = opps.length ? opps.map((o) => `
    <div class="opp-card">
      <div class="opp-head">
        <div>
          <div class="opp-title">${esc(o.home)} x ${esc(o.away)}</div>
          <div class="opp-meta">${esc(o.league)} · ${esc(timeBR(o.start))}</div>
        </div>
        <span class="ev-badge">EV ${pct(o.ev)}</span>
      </div>
      <div><strong>${esc(o.label)}</strong></div>
      <div class="opp-stats">
        <div><span class="muted">Odd</span><b>${oddFmt(o.odd)}</b></div>
        <div><span class="muted">Prob. modelo</span><b>${pct(o.prob, 0)}</b></div>
        <div><span class="muted">Odd justa</span><b>${oddFmt(o.fairOdd)}</b></div>
      </div>
      <button class="btn btn-primary btn-sm" data-bet-opp="${esc(o.matchId)}" data-market="${esc(o.market)}" data-sel="${esc(o.selection)}" data-line="${o.line ?? ''}" data-odd="${o.odd}">Lançar esta aposta</button>
    </div>`).join('') : '<div class="empty">Sem oportunidades com o filtro atual de EV mínimo.</div>';

  // Bilhetes
  const tks = live.tickets || [];
  $('#tickets').innerHTML = tks.length ? tks.map((t) => `
    <div class="ticket-card">
      <div class="opp-head">
        <div class="opp-title">${esc(t.name)}</div>
        <span class="ev-badge">Odd ${oddFmt(t.combinedOdd)}</span>
      </div>
      <div class="ticket-legs">
        ${t.legs.map((l) => `<div><span>${esc(l.home)} x ${esc(l.away)} — ${esc(l.label)}</span><b>${oddFmt(l.odd)}</b></div>`).join('')}
      </div>
      <div class="opp-stats">
        <div><span class="muted">Prob. combinada</span><b>${pct(t.combinedProb, 0)}</b></div>
        <div><span class="muted">EV</span><b class="${t.ev > 0 ? 'pos' : 'neg'}">${pct(t.ev)}</b></div>
        <div><span class="muted">Stake sugerida</span><b>${t.stakeSuggestionPct}% da banca</b></div>
      </div>
      <button class="btn btn-primary btn-sm" data-ticket="${esc(t.name)}">Lançar bilhete</button>
    </div>`).join('') : '<div class="empty">Sem bilhetes sugeridos no momento.</div>';

  // Lista de jogos
  const list = live.matches.filter((m) => !filter
    || `${m.home.name} ${m.away.name} ${m.league}`.toLowerCase().includes(filter));

  $('#games-list').innerHTML = list.length ? list.map((m) => {
    const isLive = ['LIVE', 'HT'].includes(m.status);
    const isFT = m.status === 'FT';
    const st = m.status === 'LIVE' ? `<span class="badge badge-live">${m.minute ? m.minute + "'" : 'AO VIVO'}</span>`
      : m.status === 'HT' ? '<span class="badge badge-live">Intervalo</span>'
      : isFT ? '<span class="badge badge-ft">Final</span>' : '';
    const a = m.analysis;
    const probBar = (p) => a ? `<div class="prob-bar"><i style="width:${(p * 100).toFixed(0)}%"></i></div>` : '';
    return `
      <div class="game" data-match="${esc(m.id)}">
        <div class="game-time">
          <span>${esc(timeBR(m.start))}</span>
          ${st}
        </div>
        <div class="game-teams">
          <div class="game-team">${esc(m.home.name)} ${isLive || isFT ? `<span class="score">${m.home.score ?? 0}</span>` : ''}</div>
          <div class="game-team">${esc(m.away.name)} ${isLive || isFT ? `<span class="score">${m.away.score ?? 0}</span>` : ''}</div>
          <div class="game-meta">${esc(m.league)}${m.country ? ' · ' + esc(m.country) : ''}</div>
        </div>
        <div class="game-odds">
          ${m.odds?.home ? `<button class="odd-btn" data-pick="home" data-match="${esc(m.id)}">Casa<b>${oddFmt(m.odds.home)}</b>${probBar(a?.home || 0)}<small>${a ? pct(a.home, 0) : ''}</small></button>` : ''}
          ${m.odds?.draw ? `<button class="odd-btn" data-pick="draw" data-match="${esc(m.id)}">Empate<b>${oddFmt(m.odds.draw)}</b>${probBar(a?.draw || 0)}<small>${a ? pct(a.draw, 0) : ''}</small></button>` : ''}
          ${m.odds?.away ? `<button class="odd-btn" data-pick="away" data-match="${esc(m.id)}">Fora<b>${oddFmt(m.odds.away)}</b>${probBar(a?.away || 0)}<small>${a ? pct(a.away, 0) : ''}</small></button>` : ''}
          ${m.extra?.over25 ? `<button class="odd-btn" data-pick="over25" data-match="${esc(m.id)}">Over 2.5<b>${oddFmt(m.extra.over25.over)}</b>${probBar(a?.over25 || 0)}<small>${a ? pct(a.over25, 0) : ''}</small></button>` : ''}
          ${m.extra?.btts ? `<button class="odd-btn" data-pick="btts" data-match="${esc(m.id)}">Ambas<b>${oddFmt(m.extra.btts.yes)}</b>${probBar(a?.bttsYes || 0)}<small>${a ? pct(a.bttsYes, 0) : ''}</small></button>` : ''}
        </div>
      </div>`;
  }).join('') : '<div class="empty">Nenhum jogo encontrado.</div>';
}

/* ------------------------------- Casas ------------------------------- */
function renderHouses() {
  const d = state.dashboard;
  if (!d) return;
  const grid = $('#houses-grid');
  const withActivity = d.bookmakers.filter((b) => b.bets > 0 || b.deposits > 0 || b.withdrawals > 0);
  const list = withActivity.length ? withActivity : d.bookmakers.slice(0, 6);
  grid.innerHTML = list.length ? list.map((b) => `
    <div class="house-card">
      <div class="house-card-head">
        ${houseIcon(b, 38)}
        <div>
          <strong>${esc(b.name)}</strong>
          <div class="tiny muted">${plural(b.bets, 'aposta', 'apostas')} · ${b.won}G / ${b.lost}P</div>
        </div>
      </div>
      <div class="house-metrics">
        <div class="metric"><span>Saldo na casa</span><b class="${signClass(b.balance)}">${money(b.balance)}</b></div>
        <div class="metric"><span>Lucro</span><b class="${signClass(b.profit)}">${signMoney(b.profit)}</b></div>
        <div class="metric"><span>Depositado</span><b>${money(b.deposits + b.bonus)}</b></div>
        <div class="metric"><span>ROI</span><b class="${signClass(b.roi)}">${pct(b.roi)}</b></div>
      </div>
      <div class="house-actions">
        <button class="btn btn-ghost btn-sm" data-tx="deposit" data-house="${esc(b.id || '')}">+ Depósito</button>
        <button class="btn btn-ghost btn-sm" data-tx="withdraw" data-house="${esc(b.id || '')}">− Saque</button>
        <button class="btn btn-ghost btn-sm" data-tx="bonus" data-house="${esc(b.id || '')}">Bônus</button>
      </div>
    </div>`).join('') : '<div class="empty">Cadastre uma casa e registre suas apostas.</div>';

  const tb = $('#table-transactions tbody');
  tb.innerHTML = state.transactions.length ? state.transactions.slice(0, 60).map((t) => `
    <tr>
      <td>${esc(new Date(t.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))}</td>
      <td>${houseChip(state.bookmakers.find((b) => b.id === t.bookmaker_id) || (t.bookmaker_name ? { name: t.bookmaker_name, color: t.bookmaker_color, initials: t.bookmaker_initials } : null))}</td>
      <td><span class="badge ${t.type === 'deposit' ? 'badge-won' : t.type === 'withdraw' ? 'badge-lost' : 'badge-cashout'}">${t.type === 'deposit' ? 'Depósito' : t.type === 'withdraw' ? 'Saque' : 'Bônus'}</span></td>
      <td class="num">${money(t.amount)}</td>
      <td class="muted">${esc(t.note || '')}</td>
      <td class="num"><button class="act danger" data-tx-del="${esc(t.id)}">✕</button></td>
    </tr>`).join('') : '<tr><td colspan="6" class="empty">Nenhuma movimentação registrada.</td></tr>';
}

/* ------------------------------- Configurações ------------------------------- */
function applySettingsToUI() {
  const s = state.settings || {};
  $('#set-bankroll').value = state.user?.base_bankroll ?? '';
  $('#set-kelly').value = s.kelly_fraction ?? 0.25;
  $('#set-kelly-cap').value = s.kelly_cap ?? 0.05;
  $('#set-min-ev').value = s.min_ev ?? 0.02;
  $('#set-auto-settle').checked = s.auto_settle !== 0;
  $('#set-api-football').value = '';
  $('#set-football-data').value = '';
  $('#set-name').value = state.user?.name || '';
  $('#set-email').value = state.user?.email || '';
  $('#set-ticker-speed').value = s.ticker_speed || 'normal';
  $('#set-ticker-enabled').value = String(s.ticker_enabled ?? 1);
  $('#ticker').style.display = (s.ticker_enabled ?? 1) == 0 ? 'none' : '';
  const track = $('#ticker-track');
  track.className = `ticker-track speed-${s.ticker_speed || 'normal'}`;
}

async function renderSettings() {
  applySettingsToUI();
  try {
    const st = await api('/api/live/status', { silent: true });
    const order = st.order || [];
    const rows = order.map((name) => {
      const h = st.health?.[name];
      const ok = h?.ok;
      const label = { sofascore: 'Sofascore', espn: 'ESPN', apifootball: 'API-Football', footballdata: 'football-data.org', demo: 'Demonstração' }[name] || name;
      return `<div class="prov-row">
        <span><span class="prov-dot" style="background:${ok ? 'var(--primary)' : h ? 'var(--danger)' : 'var(--muted-2)'}"></span>${esc(label)}</span>
        <span class="prov-err">${h?.error ? esc(String(h.error).slice(0, 60)) : ok ? 'OK' : 'ainda não testado'}</span>
      </div>`;
    }).join('');
    $('#provider-status').innerHTML = rows || '<div class="tiny muted">—</div>';
  } catch { /* */ }
}

/* ------------------------------- Ticker ------------------------------- */
function tickerItems() {
  const src = state.live?.ticker?.length ? state.live.ticker : null;
  if (src) return src.map((t) => ({
    status: t.status, minute: t.minute, league: t.league,
    home: t.home, away: t.away, hs: t.homeScore, as: t.awayScore,
  }));
  // fallback: monta a partir dos jogos carregados
  const ms = state.matches || [];
  return ms.filter((m) => ['LIVE', 'HT', 'FT'].includes(m.status)).map((m) => ({
    status: m.status, minute: m.minute, league: m.league,
    home: m.home.name, away: m.away.name, hs: m.home.score, as: m.away.score,
  }));
}

function updateTicker() {
  const items = tickerItems();
  if (!items.length) {
    const upcoming = (state.matches || []).filter((m) => m.status === 'NS').slice(0, 12)
      .map((m) => ({ status: 'NS', league: m.league, home: m.home.name, away: m.away.name, time: timeBR(m.start) }));
    if (!upcoming.length) return;
    const hash = JSON.stringify(upcoming);
    if (hash === state.tickerHash) return;
    state.tickerHash = hash;
    const html = upcoming.map((t) => `<div class="ticker-item">
        <span class="t-status t-ft">${esc(t.time)}</span>
        <span class="t-league">${esc(t.league)}</span>
        <span class="t-teams">${esc(t.home)} x ${esc(t.away)}</span>
      </div>`).join('');
    const track = $('#ticker-track');
    track.innerHTML = html + html;
    restartTickerAnimation(track);
    return;
  }

  const hash = JSON.stringify(items);
  if (hash === state.tickerHash) return;
  state.tickerHash = hash;

  const statusLabel = { LIVE: 'AO VIVO', HT: 'INTERVALO', FT: 'FIM', NS: 'EM BREVE' };
  const statusClass = { LIVE: 't-live', HT: 't-ht', FT: 't-ft', NS: 't-ft' };
  const html = items.map((t) => `
    <div class="ticker-item">
      <span class="t-status ${statusClass[t.status] || 't-ft'}">${statusLabel[t.status] || t.status}</span>
      ${t.status === 'LIVE' && t.minute ? `<span class="t-minute">${esc(t.minute)}'</span>` : ''}
      <span class="t-league">${esc(t.league)}</span>
      <span class="t-teams">${esc(t.home)}</span>
      <span class="t-score">${t.hs ?? 0} × ${t.as ?? 0}</span>
      <span class="t-teams">${esc(t.away)}</span>
    </div>`).join('');

  const track = $('#ticker-track');
  track.innerHTML = html + html;
  restartTickerAnimation(track);
}

function restartTickerAnimation(track) {
  track.style.animation = 'none';
  void track.offsetWidth;
  track.style.animation = '';
}

/* ------------------------------- Tempo real (SSE) ------------------------------- */
function connectStream() {
  if (state.es) state.es.close();
  const es = new EventSource(`/api/stream?token=${encodeURIComponent(state.token)}`);
  state.es = es;
  es.addEventListener('hello', () => { /* conectado */ });
  es.addEventListener('live', (e) => {
    const data = JSON.parse(e.data);
    if (data.ticker?.length) {
      state.live = { ...(state.live || {}), ticker: data.ticker, provider: data.provider, demo: data.demo };
      updateTicker();
    }
  });
  es.addEventListener('bets', async () => {
    await Promise.all([loadDashboard(), loadBets()]);
    if (state.view === 'dashboard') renderDashboard();
    if (state.view === 'bets') renderBets();
    if (state.view === 'houses') renderHouses();
  });
  es.addEventListener('toast', (e) => {
    const d = JSON.parse(e.data);
    toast(d.message, d.type || 'info', 6000);
  });
  es.addEventListener('transactions', async () => { await loadTransactions(); await loadDashboard(); renderView(); });
  es.addEventListener('bookmakers', async () => { await loadBookmakers(); renderView(); });
  es.onerror = () => { /* o navegador reconecta automaticamente */ };
}

/* ------------------------------- Cargas ------------------------------- */
async function loadBookmakers() {
  const data = await api('/api/bookmakers', { silent: true });
  state.bookmakers = data.bookmakers || [];
  fillBookmakerSelect();
}
async function loadBets() {
  const data = await api('/api/bets?limit=1000', { silent: true });
  state.bets = data.bets || [];
}
async function loadTransactions() {
  const data = await api('/api/transactions', { silent: true });
  state.transactions = data.transactions || [];
}
async function loadDashboard() {
  const period = $('#dash-period')?.value || '';
  let params = '';
  if (period === 'year') params = `?from=${new Date().getFullYear()}-01-01`;
  else if (period) {
    const d = new Date();
    d.setDate(d.getDate() - Number(period));
    params = `?from=${d.toISOString().slice(0, 10)}`;
  }
  const data = await api(`/api/stats/dashboard${params}`, { silent: true });
  state.dashboard = data;
}
async function refreshAll() {
  await Promise.all([loadDashboard(), loadBets(), loadTransactions()]);
  renderView();
}

/* ------------------------------- Modais ------------------------------- */
function openModal(title, bodyHTML, footHTML = '') {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHTML;
  $('#modal-foot').innerHTML = footHTML || '<button class="btn btn-ghost" data-close-modal>Fechar</button>';
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); }

function openEditModal(bet) {
  openModal('Editar aposta', `
    <div class="field-row">
      <div class="field"><label>Stake (R$)</label><input id="ed-stake" type="number" step="0.01" value="${bet.stake}"></div>
      <div class="field"><label>Odd</label><input id="ed-odd" type="number" step="0.01" value="${bet.odd}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Probabilidade (%)</label><input id="ed-prob" type="number" step="0.1" value="${bet.prob != null ? (bet.prob * 100).toFixed(1) : ''}"></div>
      <div class="field"><label>Casa</label><select id="ed-house">${state.bookmakers.map((b) => `<option value="${esc(b.id)}" ${b.id === bet.bookmaker_id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>Situação</label>
      <select id="ed-status">
        <option value="pending" ${bet.status === 'pending' ? 'selected' : ''}>Pendente</option>
        <option value="won" ${bet.status === 'won' ? 'selected' : ''}>Ganha</option>
        <option value="lost" ${bet.status === 'lost' ? 'selected' : ''}>Perdida</option>
        <option value="void" ${bet.status === 'void' ? 'selected' : ''}>Anulada</option>
        <option value="cashout" ${bet.status === 'cashout' ? 'selected' : ''}>Cashout</option>
      </select>
    </div>
    <div class="field"><label>Observações</label><input id="ed-notes" type="text" value="${esc(bet.notes || '')}"></div>
  `, `<button class="btn btn-ghost" data-close-modal>Cancelar</button>
      <button class="btn btn-primary" id="btn-save-edit">Salvar</button>`);

  $('#btn-save-edit').addEventListener('click', async () => {
    const body = {
      stake: Number($('#ed-stake').value),
      odd: Number($('#ed-odd').value),
      prob: $('#ed-prob').value === '' ? null : Number($('#ed-prob').value),
      bookmaker_id: $('#ed-house').value || null,
      notes: $('#ed-notes').value,
    };
    await api(`/api/bets/${bet.id}`, { method: 'PATCH', body });
    const status = $('#ed-status').value;
    if (status !== bet.status) {
      await api(`/api/bets/${bet.id}/settle`, { method: 'POST', body: { status } });
    }
    closeModal();
    toast('Aposta atualizada.', 'success');
    await refreshAll();
  });
}

function openTransactionModal(type, houseId) {
  const houses = state.bookmakers;
  openModal(type === 'deposit' ? 'Novo depósito' : type === 'withdraw' ? 'Novo saque' : 'Novo bônus', `
    <div class="field"><label>Casa de apostas</label>
      <select id="tx-house">${houses.map((b) => `<option value="${esc(b.id)}" ${b.id === houseId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
    </div>
    <div class="field"><label>Valor (R$)</label><input id="tx-amount" type="number" step="0.01" min="0" placeholder="0,00"></div>
    <div class="field"><label>Observação</label><input id="tx-note" type="text" placeholder="Ex.: PIX, cartão, promoção"></div>
  `, `<button class="btn btn-ghost" data-close-modal>Cancelar</button>
      <button class="btn btn-primary" id="btn-save-tx">Salvar</button>`);

  $('#btn-save-tx').addEventListener('click', async () => {
    const amount = Number($('#tx-amount').value);
    if (!(amount > 0)) { toast('Informe um valor válido.', 'error'); return; }
    await api('/api/transactions', {
      method: 'POST',
      body: { bookmaker_id: $('#tx-house').value || null, type, amount, note: $('#tx-note').value },
    });
    closeModal();
    toast('Movimentação registrada.', 'success');
    await Promise.all([loadTransactions(), loadDashboard()]);
    renderView();
  });
}

function openHouseModal() {
  openModal('Nova casa de apostas', `
    <div class="field"><label>Nome da casa</label><input id="nh-name" type="text" placeholder="Ex.: Betano"></div>
    <div class="field-row">
      <div class="field"><label>Cor</label><input id="nh-color" type="color" value="#3B5BDB"></div>
      <div class="field small"><label>Sigla (ícone)</label><input id="nh-initials" type="text" maxlength="3" placeholder="BT"></div>
    </div>
    <div class="field"><label>URL do logo (opcional)</label><input id="nh-logo" type="text" placeholder="https://..."></div>
  `, `<button class="btn btn-ghost" data-close-modal>Cancelar</button>
      <button class="btn btn-primary" id="btn-save-house">Salvar</button>`);

  $('#btn-save-house').addEventListener('click', async () => {
    const name = $('#nh-name').value.trim();
    if (name.length < 2) { toast('Informe o nome da casa.', 'error'); return; }
    await api('/api/bookmakers', {
      method: 'POST',
      body: { name, color: $('#nh-color').value, initials: $('#nh-initials').value, logo_url: $('#nh-logo').value || null },
    });
    closeModal();
    toast('Casa cadastrada.', 'success');
    await loadBookmakers();
    renderView();
  });
}

/* ------------------------------- Eventos ------------------------------- */
function bindEvents() {
  // Auth
  $('#auth-form').addEventListener('submit', submitAuth);
  $$('.auth-tab').forEach((t) => t.addEventListener('click', () => setAuthMode(t.dataset.authTab)));
  $('#toggle-password').addEventListener('click', () => {
    const inp = $('#auth-password');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  // Navegação
  $$('.nav-item').forEach((n) => n.addEventListener('click', () => { state.view = n.dataset.view; renderView(); }));
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => { state.view = b.dataset.goto; renderView(); }));
  $('#btn-new-bet').addEventListener('click', () => { state.view = 'newbet'; renderView(); });
  $('#logout-btn').addEventListener('click', () => { api('/api/auth/logout', { method: 'POST' }).catch(() => {}); logout(); });

  // Modal
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-modal]')) closeModal();
  });

  // Dashboard
  $('#dash-period').addEventListener('change', async () => { await loadDashboard(); renderDashboard(); });

  // Filtros de apostas
  $('#filter-search').addEventListener('input', (e) => { state.filters.q = e.target.value; renderBets(); });
  $('#filter-status').addEventListener('change', (e) => { state.filters.status = e.target.value; renderBets(); });
  $('#filter-house').addEventListener('change', (e) => { state.filters.house = e.target.value; renderBets(); });
  $('#filter-from').addEventListener('change', (e) => { state.filters.from = e.target.value; renderBets(); });
  $('#filter-to').addEventListener('change', (e) => { state.filters.to = e.target.value; renderBets(); });
  $('#btn-clear-filters').addEventListener('click', () => {
    state.filters = { status: 'all', house: '', q: '', from: '', to: '' };
    $('#filter-search').value = ''; $('#filter-status').value = 'all';
    $('#filter-house').value = ''; $('#filter-from').value = ''; $('#filter-to').value = '';
    renderBets();
  });

  // Ações das apostas
  $('#table-bets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn) betAction(btn.dataset.act, btn.dataset.id);
  });

  // Tipo de aposta
  $$('[data-bet-type]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-bet-type]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    state.betType = b.dataset.betType;
    const multi = state.betType === 'multiple';
    $('#simple-fields').style.display = multi ? 'none' : '';
    $('#multiple-fields').style.display = multi ? '' : 'none';
    if (multi) renderLegs(); else updateSummary();
  }));

  // Formulário
  $('#bet-market').addEventListener('change', fillSelectionOptions);
  $('#bet-selection').addEventListener('change', onSelectionChange);
  $('#bet-line').addEventListener('input', onSelectionChange);
  ['#bet-stake', '#bet-odd', '#bet-prob'].forEach((s) => $(s).addEventListener('input', updateSummary));
  $('#bet-odd').addEventListener('input', onSelectionChange);

  $('#btn-calc-prob').addEventListener('click', async () => {
    const m = state.selectedMatch;
    const odd = Number($('#bet-odd').value);
    if (m && m.odds) {
      try {
        const data = await api('/api/bets/probability', {
          method: 'POST',
          body: { odds: m.odds, selection: currentSelectionValue(), line: Number($('#bet-line').value) || null, odd },
        });
        if (data.probability != null) {
          $('#bet-prob').value = (data.probability * 100).toFixed(1);
          toast(`Probabilidade estimada: ${pct(data.probability)} (fonte: ${data.analysis.source === 'odds' ? 'mercado' : 'modelo'})`, 'info');
          updateSummary();
          return;
        }
      } catch { /* cai no fallback */ }
    }
    if (odd > 1) {
      const implied = (1 / odd) * 0.955; // desconta ~4,5% de margem média
      $('#bet-prob').value = (implied * 100).toFixed(1);
      toast('Estimativa a partir da própria odd (sem dados do confronto).', 'info');
      updateSummary();
    } else {
      toast('Informe a odd ou selecione um jogo do dia.', 'error');
    }
  });

  $('#bet-match-search').addEventListener('input', (e) => renderMatchSuggestions(e.target.value));
  $('#bet-match-search').addEventListener('focus', (e) => renderMatchSuggestions(e.target.value));
  $('#leg-search').addEventListener('input', (e) => renderLegSuggestions(e.target.value));
  $('#leg-search').addEventListener('focus', (e) => renderLegSuggestions(e.target.value));
  $('#btn-refresh-matches').addEventListener('click', async () => { await loadLive(true); toast('Jogos atualizados.', 'info'); });

  $('#bet-sport').addEventListener('change', () => {});

  // Múltiplas
  $('#leg-market').addEventListener('change', () => {
    const market = $('#leg-market').value;
    const sel = $('#leg-selection');
    const opts = { '1X2': ['Casa', 'Empate', 'Fora'], 'Dupla chance': ['1X', 'X2', '12'],
      'Over/Under gols': ['Over 2.5', 'Under 2.5'], 'Ambas as equipes marcam': ['Sim', 'Não'] }[market] || [];
    sel.innerHTML = opts.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
  });
  $('#leg-market').dispatchEvent(new Event('change'));
  $('#btn-add-leg').addEventListener('click', () => {
    const m = state.selectedLegMatch;
    const odd = Number($('#leg-odd').value);
    if (!m) { toast('Selecione um jogo na busca.', 'error'); return; }
    if (!(odd > 1)) { toast('Informe a odd da seleção.', 'error'); return; }
    state.legs.push({
      external_id: m.id, provider: m.provider, league: m.league, home: m.home.name, away: m.away.name,
      market: $('#leg-market').value, selection: $('#leg-selection').value,
      line: $('#leg-line').value ? Number($('#leg-line').value) : null,
      odd, prob: null, start: m.start,
    });
    renderLegs();
    $('#leg-odd').value = '';
    $('#leg-search').value = '';
    state.selectedLegMatch = null;
  });

  $('#btn-save-bet').addEventListener('click', saveBet);

  // Jogos
  $('#games-filter').addEventListener('input', renderGames);
  $('#games-date').addEventListener('change', () => { state.clientTried = false; loadLive(); });
  $('#btn-games-refresh').addEventListener('click', () => { state.clientTried = false; loadLive(true); });

  $('#games-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick]');
    if (!btn) return;
    const match = state.matches.find((m) => m.id === btn.dataset.match);
    if (!match) return;
    state.view = 'newbet';
    $$('[data-bet-type]').forEach((x) => x.classList.toggle('active', x.dataset.betType === 'simple'));
    state.betType = 'simple';
    $('#simple-fields').style.display = '';
    $('#multiple-fields').style.display = 'none';
    renderView();
    selectMatch(match, btn.dataset.pick);
  });

  $('#opportunities').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bet-opp]');
    if (!btn) return;
    const match = state.matches.find((m) => m.id === btn.dataset.betOpp);
    state.view = 'newbet';
    state.betType = 'simple';
    $('#simple-fields').style.display = '';
    $('#multiple-fields').style.display = 'none';
    renderView();
    if (match) selectMatch(match, 'custom');
    $('#bet-market').value = btn.dataset.market || '1X2';
    fillSelectionOptions();
    const sel = btn.dataset.sel || '';
    const matchOpt = [...$('#bet-selection').options].find((o) => o.value.toLowerCase() === sel.toLowerCase());
    if (matchOpt) $('#bet-selection').value = matchOpt.value;
    else {
      $('#bet-market').value = 'Outro';
      fillSelectionOptions();
      $('#bet-selection-custom').value = sel;
    }
    if (btn.dataset.line) $('#bet-line').value = btn.dataset.line;
    $('#bet-odd').value = btn.dataset.odd || '';
    onSelectionChange();
    $('#bet-stake').focus();
  });

  $('#tickets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ticket]');
    if (!btn) return;
    const ticket = (state.live.tickets || []).find((t) => t.name === btn.dataset.ticket);
    if (!ticket) return;
    state.view = 'newbet';
    state.betType = 'multiple';
    $$('[data-bet-type]').forEach((x) => x.classList.toggle('active', x.dataset.betType === 'multiple'));
    $('#simple-fields').style.display = 'none';
    $('#multiple-fields').style.display = '';
    renderView();
    state.legs = ticket.legs.map((l) => ({
      external_id: l.matchId, provider: l.provider, league: l.league, home: l.home, away: l.away,
      market: l.market, selection: l.selection, line: l.line ?? null, odd: l.odd, prob: l.prob, start: l.start,
    }));
    renderLegs();
    $('#bet-stake').focus();
    toast('Bilhete carregado. Informe o valor apostado.', 'info');
  });

  // Casas
  $('#btn-new-house').addEventListener('click', openHouseModal);
  $('#btn-new-transaction').addEventListener('click', () => openTransactionModal('deposit', state.bookmakers[0]?.id));
  $('#houses-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tx]');
    if (btn) openTransactionModal(btn.dataset.tx, btn.dataset.house);
  });
  $('#table-transactions').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-tx-del]');
    if (!btn) return;
    if (!confirm('Excluir esta movimentação?')) return;
    await api(`/api/transactions/${btn.dataset.txDel}`, { method: 'DELETE' });
    await Promise.all([loadTransactions(), loadDashboard()]);
    renderView();
  });

  // Configurações
  $('#btn-save-settings').addEventListener('click', saveSettings);
  $('#btn-change-password').addEventListener('click', async () => {
    try {
      await api('/api/settings/password', {
        method: 'POST', body: { current_password: $('#pw-current').value, new_password: $('#pw-new').value },
      });
      $('#pw-current').value = ''; $('#pw-new').value = '';
      toast('Senha alterada com sucesso.', 'success');
    } catch { /* erro já exibido */ }
  });
  $('#set-ticker-speed').addEventListener('change', () => { saveSettings(); });
  $('#set-ticker-enabled').addEventListener('change', () => { saveSettings(); });

  $('#btn-export').addEventListener('click', exportCSV);
}

/* ------------------------------- Sugestões de jogos ------------------------------- */
function renderMatchSuggestions(term) {
  const box = $('#match-suggestions');
  const q = (term || '').trim().toLowerCase();
  const list = (state.matches || []).filter((m) => !q
    || `${m.home.name} ${m.away.name} ${m.league}`.toLowerCase().includes(q)).slice(0, 30);
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="sug-list">${list.map((m, i) => `
    <div class="sug-item" data-idx="${i}">
      <span>${esc(m.home.name)} x ${esc(m.away.name)}</span>
      <small>${esc(m.league)} · ${esc(timeBR(m.start))}</small>
    </div>`).join('')}</div>`;
  $$('.sug-item', box).forEach((el) => el.addEventListener('click', () => {
    const m = list[Number(el.dataset.idx)];
    selectMatch(m, 'home');
    box.innerHTML = '';
    $('#bet-match-search').value = `${m.home.name} x ${m.away.name}`;
  }));
}

function renderLegSuggestions(term) {
  const box = $('#leg-suggestions');
  const q = (term || '').trim().toLowerCase();
  const list = (state.matches || []).filter((m) => !q
    || `${m.home.name} ${m.away.name} ${m.league}`.toLowerCase().includes(q)).slice(0, 30);
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="sug-list">${list.map((m, i) => `
    <div class="sug-item" data-idx="${i}">
      <span>${esc(m.home.name)} x ${esc(m.away.name)}</span>
      <small>${esc(m.league)} · ${esc(timeBR(m.start))}</small>
    </div>`).join('')}</div>`;
  $$('.sug-item', box).forEach((el) => el.addEventListener('click', () => {
    const m = list[Number(el.dataset.idx)];
    state.selectedLegMatch = m;
    box.innerHTML = '';
    $('#leg-search').value = `${m.home.name} x ${m.away.name}`;
    const pick = { home: m.odds?.home, draw: m.odds?.draw, away: m.odds?.away };
    const sel = $('#leg-selection');
    const val = sel.value;
    if (val?.toLowerCase() === 'casa' && pick.home) $('#leg-odd').value = pick.home.toFixed(2);
    else if (val?.toLowerCase() === 'empate' && pick.draw) $('#leg-odd').value = pick.draw.toFixed(2);
    else if (val?.toLowerCase() === 'fora' && pick.away) $('#leg-odd').value = pick.away.toFixed(2);
    else if (val?.startsWith('Over') && m.extra?.over25) $('#leg-odd').value = m.extra.over25.over.toFixed(2);
    else if (val?.startsWith('Under') && m.extra?.over25) $('#leg-odd').value = m.extra.over25.under.toFixed(2);
    else if (val === 'Sim' && m.extra?.btts) $('#leg-odd').value = m.extra.btts.yes.toFixed(2);
    else if (val === 'Não' && m.extra?.btts) $('#leg-odd').value = m.extra.btts.no.toFixed(2);
  }));
}

function selectMatch(m, pick) {
  state.selectedMatch = m;
  $('#bet-event').value = `${m.home.name} x ${m.away.name}`;
  $('#bet-league').value = m.league || '';
  $('#bet-event-date').value = (m.start || '').slice(0, 10);
  state.selectedMatchHome = m.home.name;
  state.selectedMatchAway = m.away.name;
  state.selectedMatchExternal = m.id;
  state.selectedMatchProvider = m.provider;

  if (pick && pick !== 'custom') {
    const map = { home: 'Casa', draw: 'Empate', away: 'Fora' };
    $('#bet-market').value = '1X2';
    fillSelectionOptions();
    $('#bet-selection').value = map[pick] || 'Casa';
    const o = { home: m.odds?.home, draw: m.odds?.draw, away: m.odds?.away }[pick];
    if (o) $('#bet-odd').value = o.toFixed(2);
  }
  onSelectionChange();
  toast(`Jogo selecionado: ${m.home.name} x ${m.away.name}`, 'info', 2500);
}

/* ------------------------------- Salvar aposta ------------------------------- */
async function saveBet() {
  const stake = Number($('#bet-stake').value);
  if (!(stake > 0)) { toast('Informe o valor apostado.', 'error'); return; }

  const isMultiple = state.betType === 'multiple';
  const body = {
    stake,
    odd: isMultiple ? state.legs.reduce((a, l) => a * (Number(l.odd) || 1), 1) : Number($('#bet-odd').value),
    bookmaker_id: $('#bet-bookmaker').value || null,
    prob: $('#bet-prob').value === '' ? null : Number($('#bet-prob').value),
    notes: $('#bet-notes').value || null,
    auto_settle: $('#bet-auto-settle').checked,
    is_multiple: isMultiple,
    legs: isMultiple ? state.legs : [],
    sport: $('#bet-sport').value || 'Futebol',
  };

  if (isMultiple) {
    if (state.legs.length < 2) { toast('Adicione pelo menos duas seleções ao bilhete.', 'error'); return; }
    body.market = 'Múltipla';
    body.selection = `${state.legs.length} seleções`;
    body.external_id = null;
  } else {
    if (!(body.odd > 1)) { toast('Informe uma odd válida.', 'error'); return; }
    body.market = $('#bet-market').value;
    body.selection = currentSelectionValue();
    body.line = $('#bet-line').value ? Number($('#bet-line').value) : null;
    body.home = state.selectedMatchHome || null;
    body.away = state.selectedMatchAway || null;
    body.league = $('#bet-league').value || null;
    body.event_date = $('#bet-event-date').value || null;
    body.external_id = state.selectedMatchExternal || null;
    body.provider = state.selectedMatchProvider || null;
  }

  try {
    const data = await api('/api/bets', { method: 'POST', body });
    toast('Aposta registrada! 🎯', 'success');
    // limpa o formulário
    ['#bet-stake', '#bet-odd', '#bet-prob', '#bet-notes', '#bet-event', '#bet-league', '#bet-match-search', '#bet-line'].forEach((s) => { $(s).value = ''; });
    state.selectedMatch = null; state.selectedMatchHome = null; state.selectedMatchAway = null;
    state.selectedMatchExternal = null; state.legs = [];
    renderLegs(); updateSummary();
    await refreshAll();
    state.view = 'bets';
    renderView();
  } catch { /* erro exibido pelo api() */ }
}

/* ------------------------------- Configurações ------------------------------- */
async function saveSettings() {
  const body = {
    base_bankroll: Number($('#set-bankroll').value) || 0,
    name: $('#set-name').value,
    kelly_fraction: Number($('#set-kelly').value) || 0.25,
    kelly_cap: Number($('#set-kelly-cap').value) || 0.05,
    min_ev: Number($('#set-min-ev').value) || 0.02,
    auto_settle: $('#set-auto-settle').checked ? 1 : 0,
    ticker_speed: $('#set-ticker-speed').value,
    ticker_enabled: Number($('#set-ticker-enabled').value),
  };
  const afk = $('#set-api-football').value.trim();
  const fdk = $('#set-football-data').value.trim();
  if (afk) body.api_football_key = afk;
  if (fdk) body.football_data_key = fdk;

  try {
    await api('/api/settings', { method: 'PUT', body });
    const me = await api('/api/auth/me');
    state.user = me.user;
    state.settings = me.user.settings || {};
    toast('Preferências salvas.', 'success');
    state.clientTried = false;
    await Promise.all([loadLive(true), loadDashboard()]);
    renderView();
  } catch { /* */ }
}

function exportCSV() {
  const rows = [['Data', 'Evento', 'Liga', 'Mercado', 'Seleção', 'Casa', 'Stake', 'Odd', 'Probabilidade', 'Retorno', 'Lucro', 'Situação']];
  state.bets.forEach((b) => {
    const lucro = b.status === 'won' ? b.stake * b.odd - b.stake
      : b.status === 'lost' ? -b.stake
      : b.status === 'void' ? 0 : b.return_amount - b.stake;
    rows.push([
      (b.event_date || b.created_at || '').slice(0, 10),
      b.home && b.away ? `${b.home} x ${b.away}` : (b.selection || ''),
      b.league || '', b.market || '', b.selection || '', b.bookmaker?.name || '',
      moneyPlain(b.stake), oddFmt(b.odd), b.prob != null ? (b.prob * 100).toFixed(1) : '',
      moneyPlain(b.status === 'pending' ? b.stake * b.odd : b.return_amount),
      b.status === 'pending' ? '' : moneyPlain(lucro),
      STATUS_LABEL[b.status] || b.status,
    ]);
  });
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `betcontrol-apostas-${todayISO()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ------------------------------- Init ------------------------------- */
function init() {
  bindEvents();
  setAuthMode('login');
  fillSelectionOptions();
  fillBookmakerSelect();
  $('#games-date').value = todayISO();
  $('#bet-event-date').value = todayISO();
  renderLegs();
  updateSummary();

  if (state.token) {
    api('/api/auth/me').then(async (me) => {
      state.user = me.user;
      state.settings = me.user.settings || {};
      await bootstrap();
    }).catch(() => logout());
  }

  // Atualizações periódicas de segurança (caso o SSE caia)
  setInterval(() => {
    if (!state.token) return;
    loadLive().catch(() => {});
  }, 90_000);
}

document.addEventListener('DOMContentLoaded', init);
})();
