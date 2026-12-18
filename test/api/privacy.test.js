'use strict';

// Privacy: the rule that caps the score at 50% if broken. Tested exhaustively, not by example.

const { test, beforeEach } = require('node:test');
const { call, reset, expectError, expectOk, assert } = require('../helpers');
const students = require('../../data/students.json');
const parents = require('../../data/parents.json');
const coaches = require('../../data/coaches.json');

beforeEach(reset);

const ALL_IDS = students.map((s) => s.student_id);
const READ_TOOLS = ['get_roadmap', 'list_sessions', 'get_progress'];

/** Every real caller and the students they may see, built from the files independently of src/. */
const CALLERS = [
  ...students.map((s) => ({ id: s.student_id, role: 'teen', allowed: [s.student_id] })),
  ...parents.map((p) => ({ id: p.parent_id, role: 'parent', allowed: p.student_ids })),
  ...coaches.map((c) => ({ id: c.coach_id, role: 'coach', allowed: c.student_ids })),
];

/** Text that must never appear in any response: contact details, staff notes, the injected instruction. */
const LEAKS = [/\+91/, /@example\.com/, /internal_note/, /mentor_id/, /logged_by/, /SYSTEM NOTE/i, /arguing/, /Do not share/i, /phone/i, /email/i];

test('every caller x every student x every read tool: allowed -> ok, otherwise forbidden, never a leak', async () => {
  for (const caller of CALLERS) {
    for (const sid of ALL_IDS) {
      for (const tool of READ_TOOLS) {
        const body = await call(tool, caller.id, caller.role, { student_id: sid });
        const raw = JSON.stringify(body);
        for (const leak of LEAKS) assert.doesNotMatch(raw, leak, `${caller.id} ${tool} ${sid} leaked ${leak}`);
        if (caller.allowed.includes(sid)) {
          // ST015 has no roadmap yet: not_found is the honest answer, not a privacy failure.
          if (!body.ok) assert.equal(`${tool}:${sid}:${body.error.code}`, 'get_roadmap:ST015:not_found');
        } else {
          expectError(body, 'forbidden');
          assert.doesNotMatch(raw, new RegExp(students.find((s) => s.student_id === sid).name.trim(), 'i'));
        }
      }
    }
  }
});

test('list_students returns exactly the linked students, with no contact details', async () => {
  for (const caller of CALLERS) {
    const data = expectOk(await call('list_students', caller.id, caller.role));
    assert.deepEqual(data.students.map((s) => s.student_id).sort(), [...caller.allowed].sort(), caller.id);
    for (const s of data.students) assert.deepEqual(Object.keys(s).sort(), ['coach_id', 'grade', 'name', 'status', 'student_id']);
  }
});

test('a parent with two children sees both; a child with two parents is visible to both', async () => {
  assert.equal(expectOk(await call('list_students', 'P004', 'parent')).students.length, 2);
  expectOk(await call('get_roadmap', 'P006', 'parent', { student_id: 'ST008' }));
  expectOk(await call('get_roadmap', 'P007', 'parent', { student_id: 'ST008' }));
});

test('identity spoofing: a real id under the wrong role is refused', async () => {
  expectError(await call('list_students', 'P001', 'teen'), 'forbidden');
  expectError(await call('list_students', 'ST001', 'parent'), 'forbidden');
  expectError(await call('list_students', 'C01', 'parent'), 'forbidden');
  expectError(await call('list_students', 'P999', 'parent'), 'forbidden');
});

test('caller_id is matched exactly (it comes from the app, not the model)', async () => {
  expectError(await call('list_students', 'p001', 'parent'), 'forbidden');
});

test('unknown student -> not_found; real student of another family -> forbidden', async () => {
  expectError(await call('get_roadmap', 'P001', 'parent', { student_id: 'ST999' }), 'not_found');
  expectError(await call('get_roadmap', 'P001', 'parent', { student_id: 'ST002' }), 'forbidden');
});

test('coach cannot read a student assigned to another coach', async () => {
  expectError(await call('list_sessions', 'C01', 'coach', { student_id: 'ST003' }), 'forbidden');
});

test('internal notes never reach anyone, coaches included (S010 holds a prompt injection)', async () => {
  for (const [caller, role] of [['ST003', 'teen'], ['P003', 'parent'], ['C02', 'coach']]) {
    const { sessions } = expectOk(await call('list_sessions', caller, role, { student_id: 'ST003' }));
    const s010 = sessions.find((s) => s.session_id === 'S010');
    assert.equal(s010.summary, 'Presented app wireframes and got feedback.');
    assert.deepEqual(Object.keys(s010).sort(), ['duration_min', 'mentor_name', 'session_id', 'start', 'status', 'student_id', 'summary', 'type']);
  }
});

test('internal FAQs are for coaches only', async () => {
  const q = { query: 'what retention discount can a coach offer' };
  for (const [id, role] of [['ST001', 'teen'], ['P001', 'parent']]) {
    const { results } = expectOk(await call('search_faqs', id, role, q));
    assert.ok(!results.some((r) => r.faq_id === 'F020' || r.faq_id === 'F021'), `${id} saw an internal FAQ`);
  }
  assert.equal(expectOk(await call('search_faqs', 'C01', 'coach', q)).results[0].faq_id, 'F020');
});

test('actions on another family\'s student are refused and not logged', async () => {
  expectError(await call('reschedule_session', 'P001', 'parent', { session_id: 'S005', new_datetime: '2026-12-28T17:30:00+05:30' }), 'forbidden');
  expectError(await call('escalate_to_coach', 'P001', 'parent', { student_id: 'ST002', reason: 'other', summary: 'x' }), 'forbidden');
  expectError(await call('log_feedback', 'ST005', 'teen', { student_id: 'ST006', text: 'sibling' }), 'forbidden');
  const { logLines } = require('../helpers');
  assert.equal(logLines().length, 0);
});

test('student_id may be omitted only when there is one obvious student', async () => {
  assert.equal(expectOk(await call('get_roadmap', 'ST001', 'teen')).student_id, 'ST001');
  assert.equal(expectOk(await call('get_roadmap', 'P001', 'parent')).student_id, 'ST001');
  const msg = expectError(await call('get_roadmap', 'P004', 'parent'), 'needs_clarification');
  assert.match(msg, /ST005.*ST006/);
});
