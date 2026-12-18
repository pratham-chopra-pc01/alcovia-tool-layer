'use strict';

/** Entry point: `npm start`. The app itself lives in app.js so tests can load it without a port. */

const app = require('./app');
const { port } = require('./config');

app.listen(port, () => console.log(`Alcovia tool layer on http://localhost:${port}`));
