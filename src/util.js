'use strict';
const config = require('./config');

/** Data de hoje no fuso configurado (YYYY-MM-DD). */
function todayISO(tz = config.TZ) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function addDaysISO(iso, days) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Hora local no fuso configurado (HH:MM). */
function timeInTZ(date, tz = config.TZ) {
  try {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  } catch {
    return new Date(date).toISOString().slice(11, 16);
  }
}

function dateTimeInTZ(date, tz = config.TZ) {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(date);
  } catch {
    return new Date(date).toISOString().slice(0, 16);
  }
}

const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = (v, digits = 1) => `${((Number(v) || 0) * 100).toFixed(digits).replace('.', ',')}%`;
const num = (v, digits = 2) => (Number(v) || 0).toFixed(digits).replace('.', ',');

function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
function round2(v) { return Math.round((Number(v) || 0) * 100) / 100; }

module.exports = { todayISO, addDaysISO, timeInTZ, dateTimeInTZ, brl, pct, num, clamp, round2 };
