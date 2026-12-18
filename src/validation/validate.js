'use strict';

/**
 * Request validation. Runs before any data is touched.
 *
 * The argument schemas are the same objects `GET /tools` publishes, so what the model
 * is told and what the server enforces can never drift apart.
 */

const Ajv = require('ajv');
const addFormats = require('ajv-formats');
const { invalid } = require('../lib/errors');

// No type coercion: "1" and 1 are different things, and a model that sends the wrong
// type should hear about it rather than have it guessed.
const ajv = new Ajv({ allErrors: false, coerceTypes: false, strict: true });
addFormats(ajv, ['date', 'date-time']);

/** Arguments that hold ids. The model may send "st001 "; the data uses "ST001". */
const ID_ARGS = new Set(['student_id', 'session_id']);

const ROLES = ['teen', 'parent', 'coach'];

const checkEnvelope = ajv.compile({
  type: 'object',
  required: ['caller_id', 'role'],
  properties: {
    caller_id: { type: 'string', minLength: 1, maxLength: 40 },
    role: { enum: ROLES },
    args: { type: 'object' },
  },
});

/** Turns Ajv's first error into one sentence a model can act on. */
function describe(error, root) {
  const field = error.instancePath ? error.instancePath.slice(1).replace(/\//g, '.') : root;
  const p = error.params;
  switch (error.keyword) {
    case 'required': return `Missing required ${root === 'args' ? 'argument' : 'field'} "${p.missingProperty}".`;
    case 'additionalProperties': return `Unknown ${root === 'args' ? 'argument' : 'field'} "${p.additionalProperty}". Remove it.`;
    case 'enum': return `"${field}" must be one of: ${p.allowedValues.join(', ')}.`;
    case 'type': return `"${field}" must be of type ${p.type}.`;
    case 'minLength': return `"${field}" must not be empty.`;
    case 'maxLength': return `"${field}" is too long (max ${p.limit} characters).`;
    case 'format':
      return p.format === 'date'
        ? `"${field}" must be a real calendar date in YYYY-MM-DD form, e.g. 2026-12-01.`
        : `"${field}" must be an ISO 8601 date-time with seconds and a timezone offset, e.g. 2026-12-28T17:30:00+05:30.`;
    default: return `"${field}" ${error.message}.`;
  }
}

/**
 * Checks the request body shape and returns `{ callerId, role, args }`.
 * The body may be undefined (no JSON content-type) or an array; both are refused.
 * @param {unknown} body
 */
function parseEnvelope(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid('Request body must be a JSON object: { "caller_id", "role", "args" } with Content-Type: application/json.');
  }
  if (!checkEnvelope(body)) throw invalid(describe(checkEnvelope.errors[0], 'body'));
  if (body.args !== undefined && (body.args === null || Array.isArray(body.args))) {
    throw invalid('"args" must be a JSON object.');
  }
  return { callerId: body.caller_id, role: body.role, args: body.args ?? {} };
}

/**
 * Cleans then validates tool arguments against the tool's schema.
 * - null means "not given": models often send null for optional arguments.
 * - strings are trimmed, so "   " fails minLength instead of slipping through.
 * - id arguments are upper-cased.
 * Unknown arguments are rejected (schemas use additionalProperties: false), which also
 * blocks "__proto__" / "constructor" keys.
 * @param {(data: unknown) => boolean} validator compiled schema
 * @param {object} rawArgs
 */
function parseArgs(validator, rawArgs) {
  // Null prototype: with a plain {}, `args["__proto__"] = {...}` would swap the prototype
  // instead of adding a key, letting a forged student_id pass "required" unseen.
  const args = Object.create(null);
  for (const [key, value] of Object.entries(rawArgs)) {
    if (value === null) continue;
    if (typeof value !== 'string') args[key] = value;
    else args[key] = ID_ARGS.has(key) ? value.trim().toUpperCase() : value.trim();
  }
  if (!validator(args)) throw invalid(describe(validator.errors[0], 'args'));
  return args;
}

module.exports = { ajv, parseEnvelope, parseArgs };
