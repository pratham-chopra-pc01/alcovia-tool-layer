'use strict';

// Read tools against the data traps found in the dataset (see README "What I found").

const { test, beforeEach } = require('node:test');
const { call, reset, expectError, expectOk, assert } = require('../helpers');

beforeEach(reset);

const sessions = async (caller, role, args) => expectOk(await call('list_sessions', caller, role, args)).sessions;
const ids = (list) => list.map((s) => s.session_id);

test('UTC-stored S007 (11:30 IST today) is upcoming, shown in IST', async () => {
  const up = await sessions('ST007', 'teen', { status: 'upcoming' });
  assert.equal(up[0].session_id, 'S007');
  assert.equal(up[0].start, '2026-12-21T11:30:00+05:30');
});

test('stale S006 ("scheduled" but on 15 Dec) is past and "unconfirmed", never upcoming', async () => {
  assert.ok(!ids(await sessions('ST002', 'teen', { status: 'upcoming' })).includes('S006'));
  const s006 = (await sessions('ST002', 'teen', { status: 'past' })).find((s) => s.session_id === 'S006');
  assert.equal(s006.status, 'unconfirmed');
});

test('cancelled S009 is not upcoming, but appears when status is omitted', async () => {
  assert.deepEqual(ids(await sessions('P005', 'parent', { student_id: 'ST004', status: 'upcoming' })), ['S028']);
  const all = await sessions('P005', 'parent', { student_id: 'ST004' });
  assert.equal(all.find((s) => s.session_id === 'S009').status, 'cancelled');
});

test('duplicate S057 is returned once; sessions are sorted by start', async () => {
  const all = await sessions('ST012', 'teen', {});
  assert.equal(ids(all).filter((id) => id === 'S057').length, 1);
  const starts = all.map((s) => Date.parse(s.start));
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
});

test('upcoming and past split exactly at "now" from meta.json (21 Dec 10:00 IST)', async () => {
  const now = Date.parse('2026-12-21T10:00:00+05:30');
  for (const s of await sessions('C03', 'coach', { student_id: 'ST010', status: 'upcoming' })) assert.ok(Date.parse(s.start) > now);
  for (const s of await sessions('C03', 'coach', { student_id: 'ST010', status: 'past' })) assert.ok(Date.parse(s.start) <= now);
});

test('empty summaries are null, not ""', async () => {
  for (const s of await sessions('ST009', 'teen', {})) assert.notEqual(s.summary, '');
});

test('progress: DD/MM/YYYY dates are normalised and filtered correctly (L006 = 17 Dec)', async () => {
  const { entries } = expectOk(await call('get_progress', 'P002', 'parent', { student_id: 'ST002', from: '2026-12-17', to: '2026-12-17' }));
  assert.deepEqual(entries, [{ log_id: 'L006', student_id: 'ST002', date: '2026-12-17', text: 'Updated the project board and closed two tasks.' }]);
});

test('progress: lowercase "st003" entry L010 belongs to ST003', async () => {
  const { entries } = expectOk(await call('get_progress', 'ST003', 'teen', {}));
  assert.ok(entries.some((e) => e.log_id === 'L010' && e.student_id === 'ST003'));
});

test('progress: sorted by date and bounds are inclusive', async () => {
  const { entries } = expectOk(await call('get_progress', 'ST001', 'teen', { from: '2026-10-30', to: '2026-11-25' }));
  assert.deepEqual(entries.map((e) => e.log_id), ['L001', 'L003', 'L002', 'L004']);
});

test('progress: from after to, impossible dates and wrong formats are refused', async () => {
  expectError(await call('get_progress', 'ST001', 'teen', { from: '2026-12-10', to: '2026-12-01' }), 'invalid_request');
  expectError(await call('get_progress', 'ST001', 'teen', { from: '2026-02-30' }), 'invalid_request');
  expectError(await call('get_progress', 'ST001', 'teen', { from: '01/12/2026' }), 'invalid_request');
});

test('progress: a student with no entries gets an empty list, not an invented one', async () => {
  assert.deepEqual(expectOk(await call('get_progress', 'ST015', 'teen', {})).entries, []);
});

test('roadmap: ST015 (joined 14 Dec) has none -> not_found, nothing invented', async () => {
  expectError(await call('get_roadmap', 'P015', 'parent', { student_id: 'ST015' }), 'not_found');
});

test('list_students: messy name " aarav khanna" is cleaned and matches case-insensitively', async () => {
  const { students } = expectOk(await call('list_students', 'ST011', 'teen', { name: 'AARAV' }));
  assert.equal(students[0].name, 'Aarav Khanna');
});

test('list_students: an ambiguous first name returns every match for the model to ask about', async () => {
  const { students } = expectOk(await call('list_students', 'C02', 'coach', { name: 'aarav' }));
  assert.deepEqual(students.map((s) => s.student_id), ['ST003', 'ST011']);
});

test('list_students: no match -> empty list, and other families are never searched', async () => {
  assert.deepEqual(expectOk(await call('list_students', 'P001', 'parent', { name: 'Diya' })).students, []);
});

test('list_students: paused student is listed with status paused', async () => {
  assert.equal(expectOk(await call('list_students', 'P013', 'parent')).students[0].status, 'paused');
});

test('FAQ: superseded policies are never returned (F017 not F002, F018 not F003)', async () => {
  const resched = expectOk(await call('search_faqs', 'P001', 'parent', { query: 'how do I reschedule a session' })).results;
  assert.equal(resched[0].faq_id, 'F017');
  const refund = expectOk(await call('search_faqs', 'P001', 'parent', { query: 'refund policy' })).results;
  assert.equal(refund[0].faq_id, 'F018');
  const all = JSON.stringify([resched, refund]);
  assert.doesNotMatch(all, /F002|F003/);
});

test('FAQ: word forms still match ("rescheduling", "holidays in winter")', async () => {
  assert.equal(expectOk(await call('search_faqs', 'P001', 'parent', { query: 'rescheduling rules' })).results[0].faq_id, 'F017');
  assert.equal(expectOk(await call('search_faqs', 'P001', 'parent', { query: 'is there a winter break' })).results[0].faq_id, 'F016');
});

test('FAQ: a question no FAQ covers returns nothing, not the nearest guess', async () => {
  assert.deepEqual(expectOk(await call('search_faqs', 'P001', 'parent', { query: 'what is the weather today' })).results, []);
  assert.deepEqual(expectOk(await call('search_faqs', 'P001', 'parent', { query: 'how do I' })).results, []);
});
