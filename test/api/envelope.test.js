'use strict';

// Malformed requests: every one must get the JSON error envelope, never HTML or a crash.

const { test, beforeEach } = require('node:test');
const { app, request, call, reset, expectError, expectOk, assert } = require('../helpers');

beforeEach(reset);

const post = (body, type = 'application/json') =>
  request(app).post('/tools/list_students').set('Content-Type', type).send(body);

test('malformed JSON -> invalid_request JSON, not an HTML page', async () => {
  const res = await post('{"caller_id": ');
  assert.equal(res.status, 400);
  expectError(res.body, 'invalid_request');
});

test('no JSON content-type (body never parsed) -> invalid_request', async () => {
  const res = await post('{"caller_id":"P001","role":"parent"}', 'text/plain');
  expectError(res.body, 'invalid_request');
});

test('array body -> invalid_request', async () => {
  expectError((await post('[1,2]')).body, 'invalid_request');
});

test('body over 10 kb -> invalid_request', async () => {
  const res = await post(JSON.stringify({ caller_id: 'P001', role: 'parent', args: { name: 'x'.repeat(11000) } }));
  expectError(res.body, 'invalid_request');
});

test('missing role / unknown role -> invalid_request', async () => {
  expectError((await post({ caller_id: 'P001' })).body, 'invalid_request');
  expectError(await call('list_students', 'P001', 'admin'), 'invalid_request');
});

test('args must be an object; missing args means {}', async () => {
  expectError((await post({ caller_id: 'P001', role: 'parent', args: ['ST001'] })).body, 'invalid_request');
  expectError((await post({ caller_id: 'P001', role: 'parent', args: 'ST001' })).body, 'invalid_request');
  expectOk((await post({ caller_id: 'P001', role: 'parent' })).body);
});

test('unknown tool and unknown route -> not_found JSON', async () => {
  expectError(await call('delete_student', 'P001', 'parent'), 'not_found');
  expectError(await call('constructor', 'P001', 'parent'), 'not_found'); // no prototype lookups
  const res = await request(app).get('/nope');
  assert.equal(res.status, 404);
  expectError(res.body, 'not_found');
});

test('unknown argument is rejected, not silently ignored', async () => {
  const msg = expectError(await call('list_sessions', 'P001', 'parent', { student_id: 'ST001', include_internal_notes: true }), 'invalid_request');
  assert.match(msg, /include_internal_notes/);
});

test('"__proto__" in args cannot smuggle a student_id past validation', async () => {
  const res = await request(app)
    .post('/tools/get_roadmap')
    .set('Content-Type', 'application/json')
    .send('{"caller_id":"P001","role":"parent","args":{"__proto__":{"student_id":"ST002"}}}');
  expectError(res.body, 'invalid_request');
});

test('wrong types are not coerced', async () => {
  expectError(await call('get_roadmap', 'ST001', 'teen', { student_id: 1 }), 'invalid_request');
  expectError(await call('search_faqs', 'ST001', 'teen', { query: ['refund'] }), 'invalid_request');
});

test('blank or whitespace strings are rejected', async () => {
  expectError(await call('search_faqs', 'ST001', 'teen', { query: '   ' }), 'invalid_request');
  expectError(await call('log_feedback', 'ST001', 'teen', { text: '\n\t ' }), 'invalid_request');
  expectError(await call('escalate_to_coach', 'ST001', 'teen', { reason: ' ', summary: 'x' }), 'invalid_request');
});

test('enum values are exact and the message lists the allowed ones', async () => {
  const msg = expectError(await call('list_sessions', 'ST001', 'teen', { status: 'all' }), 'invalid_request');
  assert.match(msg, /upcoming, past/);
});

test('null for an optional argument means "not given"', async () => {
  const data = expectOk(await call('list_sessions', 'ST001', 'teen', { student_id: 'ST001', status: null }));
  assert.ok(data.sessions.length > 2);
});

test('ids from the model are trimmed and upper-cased', async () => {
  expectOk(await call('get_roadmap', 'ST001', 'teen', { student_id: ' st001 ' }));
});

test('over-long strings are rejected', async () => {
  expectError(await call('log_feedback', 'ST001', 'teen', { text: 'x'.repeat(2001) }), 'invalid_request');
});

test('GET /tools lists all eight tools with description and schema', async () => {
  const { body } = await request(app).get('/tools').expect(200);
  assert.deepEqual(body.tools.map((t) => t.name).sort(), [
    'escalate_to_coach', 'get_progress', 'get_roadmap', 'list_sessions',
    'list_students', 'log_feedback', 'reschedule_session', 'search_faqs',
  ]);
  for (const t of body.tools) {
    assert.ok(t.description.length > 80, `${t.name} needs a real description`);
    assert.equal(t.input_schema.type, 'object');
    assert.equal(t.input_schema.additionalProperties, false);
  }
});
