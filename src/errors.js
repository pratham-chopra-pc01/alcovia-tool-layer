'use strict';

/**
 * The only error a tool is allowed to throw on purpose.
 * The server turns it into `{ ok: false, error: { code, message } }`.
 * `message` is read by the model, so it says what went wrong and what to do next.
 */
class ToolError extends Error {
  /**
   * @param {'forbidden'|'not_found'|'invalid_request'|'needs_clarification'} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** HTTP status for each error code. The body is the contract; the status is a courtesy. */
const HTTP_STATUS = {
  invalid_request: 400,
  forbidden: 403,
  not_found: 404,
  needs_clarification: 422,
};

const forbidden = (msg) => new ToolError('forbidden', msg);
const notFound = (msg) => new ToolError('not_found', msg);
const invalid = (msg) => new ToolError('invalid_request', msg);
const clarify = (msg) => new ToolError('needs_clarification', msg);

module.exports = { ToolError, HTTP_STATUS, forbidden, notFound, invalid, clarify };
