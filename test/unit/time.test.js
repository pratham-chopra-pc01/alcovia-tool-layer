'use strict';

// Unit tests for the date helpers: every data trap about time goes through these.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseDateTime, toIST, istParts, normaliseDate } = require('../../src/lib/time');

test('toIST renders any instant on the IST wall clock', () => {
  assert.equal(toIST(parseDateTime('2026-12-21T06:00:00Z')), '2026-12-21T11:30:00+05:30'); // S007
  assert.equal(toIST(parseDateTime('2026-12-31T20:00:00Z')), '2027-01-01T01:30:00+05:30'); // crosses the year
});

test('parseDateTime accepts a space separator and rejects garbage', () => {
  assert.equal(toIST(parseDateTime('2026-12-28 17:30:00+05:30')), '2026-12-28T17:30:00+05:30');
  assert.equal(parseDateTime('next monday'), null);
});

test('istParts uses the IST calendar day, not the UTC one', () => {
  const p = istParts(parseDateTime('2026-12-29T19:00:00Z')); // 30 Dec 00:30 IST
  assert.deepEqual([p.month, p.day, p.minutes, p.ymd], [12, 30, 30, '2026-12-30']);
});

test('normaliseDate reads DD/MM/YYYY day-first and rejects impossible dates', () => {
  assert.equal(normaliseDate('17/12/2026'), '2026-12-17');
  assert.equal(normaliseDate('07/12/2026'), '2026-12-07');
  assert.equal(normaliseDate(' 2026-11-02 '), '2026-11-02');
  assert.equal(normaliseDate('31/02/2026'), null);
  assert.equal(normaliseDate('2026-13-01'), null);
  assert.equal(normaliseDate('Dec 7'), null);
});
