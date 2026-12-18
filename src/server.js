'use strict';

/**
 * HTTP layer: routes and error formatting only. No business rules live here.
 *
 *   GET  /tools         -> tool catalog for the model
 *   POST /tools/:name   -> run a tool
 *   POST /reset         -> restore original data, clear the action log
 */

const express = require('express');
const { runTool, catalog } = require('./tools');
const { reset } = require('./data');
const { ToolError, HTTP_STATUS, notFound, invalid } = require('./errors');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' })); // tool calls are small; a 10 kb cap stops oversized bodies early

const fail = (res, err) =>
  res.status(HTTP_STATUS[err.code] ?? 400).json({ ok: false, error: { code: err.code, message: err.message } });

app.get('/tools', (req, res) => res.json({ tools: catalog() }));

app.post('/tools/:name', (req, res) => {
  res.json({ ok: true, data: runTool(req.params.name, req.body) });
});

app.post('/reset', (req, res) => {
  reset();
  res.json({ ok: true, data: { reset: true } });
});

// Unknown route: same envelope as everything else, never Express's HTML page.
app.use((req, res) => fail(res, notFound(`No route ${req.method} ${req.path}. Use GET /tools, POST /tools/<name> or POST /reset.`)));

// Every error ends here (Express 5 forwards thrown and async errors automatically).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof ToolError) return fail(res, err);
  if (err.type === 'entity.parse.failed') return fail(res, invalid('Request body is not valid JSON.'));
  if (err.type === 'entity.too.large') return fail(res, invalid('Request body is too large (max 10 kb).'));
  if (err.status >= 400 && err.status < 500) return fail(res, invalid(err.message));
  // A bug or I/O failure. The detail stays in the server log; the model gets no stack trace.
  // The contract has no "internal" code, so invalid_request is used with a message that says what happened.
  console.error('[error]', err);
  res.status(500).json({
    ok: false,
    error: { code: 'invalid_request', message: 'The server hit an unexpected error. Nothing was changed. Try again later.' },
  });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`Alcovia tool layer on http://localhost:${port}`));
}

module.exports = app;
