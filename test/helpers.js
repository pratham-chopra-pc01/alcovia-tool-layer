'use strict';

/**
 * Shared test helpers. Each test file runs in its own process, so each gets its own
 * action log (by pid) and never touches the real actions_log.jsonl.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

process.env.ACTIONS_LOG = path.join(os.tmpdir(), `alcovia-test-${process.pid}.jsonl`);
console.warn = () => {}; // silence expected data-cleaning warnings in test output

const request = require('supertest');
const app = require('../src/server');

/** POST /tools/<tool> and return the JSON body. */
const call = async (tool, caller_id, role, args = {}) =>
  (await request(app).post(`/tools/${tool}`).send({ caller_id, role, args })).body;

const reset = () => request(app).post('/reset').expect(200);

/** Lines of the action log written so far. */
const logLines = () =>
  fs.readFileSync(process.env.ACTIONS_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

/** Asserts a refusal with the given code and returns the message for further checks. */
function expectError(body, code) {
  assert.equal(body.ok, false, `expected ${code}, got ok: ${JSON.stringify(body).slice(0, 300)}`);
  assert.equal(body.error.code, code, body.error.message);
  assert.equal(typeof body.error.message, 'string');
  return body.error.message;
}

/** Asserts success and returns `data`. */
function expectOk(body) {
  assert.equal(body.ok, true, `expected ok, got ${JSON.stringify(body).slice(0, 300)}`);
  return body.data;
}

module.exports = { app, request, call, reset, logLines, expectError, expectOk, assert };
