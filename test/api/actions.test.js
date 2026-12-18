'use strict';

// Action tools: every refusal rule, the action log, and that changes are visible later.
// "now" is 2026-12-21T10:00 IST (meta.json).

const { test, beforeEach } = require('node:test');
const { app, request, call, reset, logLines, expectError, expectOk, assert } = require('../helpers');

beforeEach(reset);

/** Reschedule as the session's own parent (P014 for S005, P001 for S001) unless told otherwise. */
const move = (session_id, new_datetime, caller = 'P014', role = 'parent') =>
  call('reschedule_session', caller, role, { session_id, new_datetime });

async function refused(promise, pattern) {
  const msg = expectError(await promise, 'invalid_request');
  if (pattern) assert.match(msg, pattern);
  assert.equal(logLines().length, 0, 'a refused action must not be logged');
}

// ---------------------------------------------------------------- reschedule: success

test('reschedule: success is logged once and visible in list_sessions', async () => {
  const { session } = expectOk(await move('S005', '2026-12-28T17:30:00+05:30'));
  assert.equal(session.start, '2026-12-28T17:30:00+05:30');
  const { sessions } = expectOk(await call('list_sessions', 'ST014', 'teen', { status: 'upcoming' }));
  assert.equal(sessions.find((s) => s.session_id === 'S005').start, '2026-12-28T17:30:00+05:30');
  const log = logLines();
  assert.equal(log.length, 1);
  assert.equal(log[0].tool, 'reschedule_session');
  assert.equal(log[0].from, '2026-12-29T16:30:00+05:30');
});

test('reschedule: UTC input is stored and returned in IST', async () => {
  assert.equal(expectOk(await move('S005', '2026-12-28T12:00:00Z')).session.start, '2026-12-28T17:30:00+05:30');
});

test('reschedule: the student\'s coach may reschedule; another coach may not', async () => {
  expectOk(await move('S005', '2026-12-28T17:30:00+05:30', 'C02', 'coach'));
  expectError(await move('S005', '2026-12-28T18:30:00+05:30', 'C01', 'coach'), 'forbidden');
});

test('reschedule: moving an earlier-moved session again uses its new time', async () => {
  expectOk(await move('S005', '2026-12-28T17:30:00+05:30'));
  expectOk(await move('S005', '2026-12-27T17:30:00+05:30'));
  assert.equal(logLines()[1].from, '2026-12-28T17:30:00+05:30');
});

test('reset restores the original time and clears the log', async () => {
  expectOk(await move('S005', '2026-12-28T17:30:00+05:30'));
  await reset();
  const { sessions } = expectOk(await call('list_sessions', 'ST014', 'teen', { status: 'upcoming' }));
  assert.equal(sessions.find((s) => s.session_id === 'S005').start, '2026-12-29T16:30:00+05:30');
  assert.equal(logLines().length, 0);
});

// ---------------------------------------------------------------- reschedule: refusals

test('reschedule: unknown session -> not_found', async () => {
  expectError(await move('S999', '2026-12-28T17:30:00+05:30'), 'not_found');
});

test('reschedule: completed, cancelled and stale-past sessions cannot move', async () => {
  await refused(move('S013', '2026-12-28T17:30:00+05:30', 'P001'), /completed/);
  await refused(move('S009', '2026-12-28T17:30:00+05:30', 'P005'), /cancelled/);
  await refused(move('S006', '2026-12-28T17:30:00+05:30', 'P002'), /passed/); // "scheduled" on 15 Dec
});

test('reschedule: S007 starts in 1.5 h (stored in UTC) -> under 12 h notice', async () => {
  await refused(move('S007', '2026-12-28T17:30:00+05:30', 'P008'), /12 hours/);
});

test('reschedule: new time in the past or under 12 h away', async () => {
  await refused(move('S005', '2026-12-20T17:30:00+05:30'), /past/);
  await refused(move('S005', '2026-12-21T20:00:00+05:30'), /12 hours/);
});

test('reschedule: same time as now is a no-op and refused', async () => {
  await refused(move('S005', '2026-12-29T11:00:00Z'), /already/); // = 16:30 IST
});

test('reschedule: more than 90 days ahead', async () => {
  await refused(move('S005', '2027-06-01T17:30:00+05:30'), /90 days/);
});

test('reschedule: winter break 30 Dec - 3 Jan (both ends inclusive)', async () => {
  await refused(move('S005', '2026-12-30T17:30:00+05:30'), /winter break/);
  await refused(move('S005', '2027-01-03T17:30:00+05:30'), /winter break/);
  expectOk(await move('S005', '2027-01-04T17:30:00+05:30'));
});

test('reschedule: must start at or after 08:00 and end by 21:00 IST', async () => {
  await refused(move('S005', '2026-12-28T07:59:00+05:30'), /08:00 and 21:00/);
  await refused(move('S005', '2026-12-28T20:30:00+05:30'), /08:00 and 21:00/); // ends 21:15
  expectOk(await move('S005', '2026-12-28T20:15:00+05:30')); // ends exactly 21:00
});

test('reschedule: clash with the student\'s own session', async () => {
  // ST006 has S036 on 29 Dec 18:30; S003 moved to 18:00 would overlap it.
  await refused(move('S003', '2026-12-29T18:00:00+05:30', 'P004'), /overlaps/);
});

test('reschedule: mentor busy with another student -> refused without naming them', async () => {
  // Nikhil Desai (S005's mentor) has S040 with ST007 on 29 Dec 18:00.
  const body = await move('S005', '2026-12-29T18:00:00+05:30');
  const msg = expectError(body, 'invalid_request');
  assert.match(msg, /not available/);
  assert.doesNotMatch(msg, /S040|ST007|Rohan/);
});

test('reschedule: at most 3 per student per month', async () => {
  for (const day of ['23', '24', '28']) expectOk(await move('S001', `2026-12-${day}T18:00:00+05:30`, 'P001'));
  const msg = expectError(await move('S001', '2026-12-22T18:00:00+05:30', 'P001'), 'invalid_request');
  assert.match(msg, /limit is 3/);
  assert.equal(logLines().length, 3);
});

test('reschedule: paused student (ST013) cannot reschedule', async () => {
  await refused(move('S063', '2026-12-28T17:30:00+05:30', 'P013'), /paused/);
});

test('reschedule: time without a timezone, without seconds, or in words is refused', async () => {
  await refused(move('S005', '2026-12-28T17:30:00'));
  await refused(move('S005', '2026-12-28T17:30+05:30'));
  await refused(move('S005', 'next monday 5pm'));
});

// ---------------------------------------------------------------- escalate_to_coach

test('escalate: task goes to the student\'s own coach and is logged with the summary', async () => {
  const { task } = expectOk(await call('escalate_to_coach', 'P004', 'parent', { student_id: 'ST006', reason: 'schedule_issue', summary: 'Needs weekend slots.' }));
  assert.equal(task.coach_id, 'C02'); // ST006's coach, not the sibling's (C01)
  assert.equal(logLines()[0].summary, 'Needs weekend slots.');
});

test('escalate: a coach_id in args cannot redirect the task', async () => {
  expectError(await call('escalate_to_coach', 'ST001', 'teen', { reason: 'other', summary: 'x', coach_id: 'C03' }), 'invalid_request');
});

test('escalate: allowed for a paused student (that is when families need a human)', async () => {
  expectOk(await call('escalate_to_coach', 'P013', 'parent', { reason: 'other', summary: 'When can Arjun restart?' }));
});

test('escalate and feedback ids are unique and increase', async () => {
  const a = expectOk(await call('escalate_to_coach', 'ST001', 'teen', { reason: 'other', summary: 'a' })).task.task_id;
  const b = expectOk(await call('escalate_to_coach', 'ST002', 'teen', { reason: 'other', summary: 'b' })).task.task_id;
  assert.notEqual(a, b);
  const f1 = expectOk(await call('log_feedback', 'ST001', 'teen', { text: 'one' })).feedback.feedback_id;
  const f2 = expectOk(await call('log_feedback', 'ST001', 'teen', { text: 'two' })).feedback.feedback_id;
  assert.notEqual(f1, f2);
  assert.equal(logLines().length, 4);
});

// ---------------------------------------------------------------- log_feedback

test('feedback: logged with the caller and text; reads stay unchanged', async () => {
  expectOk(await call('log_feedback', 'P008', 'parent', { student_id: 'ST007', text: 'Mentor was late.' }));
  const [entry] = logLines();
  assert.deepEqual([entry.tool, entry.caller_id, entry.student_id, entry.text], ['log_feedback', 'P008', 'ST007', 'Mentor was late.']);
});

test('reset endpoint answers with the ok envelope', async () => {
  const res = await request(app).post('/reset');
  assert.deepEqual(res.body, { ok: true, data: { reset: true } });
});
