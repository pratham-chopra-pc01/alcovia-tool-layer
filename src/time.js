'use strict';

/**
 * Time helpers. Everything the service does happens in IST (Asia/Kolkata).
 * IST is a fixed +05:30 with no daylight saving, so plain Date arithmetic is exact
 * and no timezone library is needed.
 */

const IST_OFFSET_MS = 330 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Parse an ISO date-time that carries an explicit offset ("Z" or "+05:30").
 * Accepts a space instead of "T" (RFC 3339 allows it). Returns null if unparseable.
 * Times without an offset are rejected earlier by the schema: "17:30" alone is ambiguous.
 * @param {string} value
 * @returns {Date|null}
 */
function parseDateTime(value) {
  const d = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Format any instant as IST, e.g. "2026-12-21T11:30:00+05:30".
 * Data mixes "Z" and "+05:30"; output is always IST so the model never converts.
 * @param {Date} date
 */
function toIST(date) {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 19) + '+05:30';
}

/**
 * Calendar fields of an instant as seen on an IST wall clock.
 * @param {Date} date
 * @returns {{ year: number, month: number, day: number, minutes: number, ymd: string }}
 *   month is 1-12; minutes is minutes since IST midnight; ymd is "YYYY-MM-DD".
 */
function istParts(date) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    ymd: shifted.toISOString().slice(0, 10),
  };
}

/**
 * Normalise a calendar date to "YYYY-MM-DD".
 * Data has two formats: ISO and "DD/MM/YYYY". Slash dates are read day-first:
 * the only unambiguous one ("17/12/2026") is day-first, and day-first puts the
 * ambiguous ones (07/12, 09/11) inside the same Oct-Dec window as every other entry.
 * @param {string} value
 * @returns {string|null} null when the value is not a real calendar date
 */
function normaliseDate(value) {
  const s = String(value).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : [];
  if (!y) return null;
  const ymd = `${y}-${m}-${d}`;
  // Round-trip rejects impossible dates such as 2026-02-30.
  const check = new Date(`${ymd}T00:00:00Z`);
  return !Number.isNaN(check.getTime()) && check.toISOString().startsWith(ymd) ? ymd : null;
}

module.exports = { HOUR_MS, DAY_MS, parseDateTime, toIST, istParts, normaliseDate };
