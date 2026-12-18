'use strict';

/**
 * Tool registry and the single path every tool call takes:
 *   known tool -> valid envelope -> real caller -> valid args -> handler.
 *
 * Each tool module exports { name, description, schema, handler(caller, args) }:
 *   - description + schema are what GET /tools publishes for the model;
 *   - the same schema validates incoming args, so docs and enforcement cannot drift;
 *   - handlers never decide privacy themselves: they go through auth/access.js.
 */

const { resolveCaller } = require('../auth/access');
const { ajv, parseEnvelope, parseArgs } = require('../validation/validate');
const { notFound } = require('../lib/errors');

const TOOLS = new Map(
  [
    require('./list-students'),
    require('./get-roadmap'),
    require('./list-sessions'),
    require('./get-progress'),
    require('./search-faqs'),
    require('./reschedule-session'),
    require('./escalate-to-coach'),
    require('./log-feedback'),
  ].map((tool) => [tool.name, { ...tool, validate: ajv.compile(tool.schema) }]),
);

/** What GET /tools returns: name, description and JSON schema of each tool. */
const catalog = () => [...TOOLS.values()].map(({ name, description, schema }) => ({ name, description, input_schema: schema }));

/**
 * Runs one tool call. Throws ToolError for every expected failure.
 * A Map (not an object) holds the tools, so names like "constructor" find nothing.
 * @param {string} name
 * @param {unknown} body
 */
function runTool(name, body) {
  const tool = TOOLS.get(name);
  if (!tool) throw notFound(`Unknown tool "${name}". Available tools: ${[...TOOLS.keys()].join(', ')}.`);
  const { callerId, role, args } = parseEnvelope(body);
  const caller = resolveCaller(callerId, role);
  return tool.handler(caller, parseArgs(tool.validate, args));
}

module.exports = { runTool, catalog };
