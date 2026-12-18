'use strict';

// Every example in data/sample_calls.json must come back exactly as published.

const { test, beforeEach } = require('node:test');
const { request, app, reset, assert } = require('../helpers');
const samples = require('../../data/sample_calls.json');

beforeEach(reset);

for (const sample of samples) {
  test(`sample ${sample.tool} matches the published response`, async () => {
    const res = await request(app).post(`/tools/${sample.tool}`).send(sample.request);
    if (sample.tool === 'search_faqs') {
      // Per the sample's note: the right entry must come first; extra relevant entries are allowed.
      assert.equal(res.body.ok, true);
      assert.deepEqual(res.body.data.results[0], sample.response.data.results[0]);
    } else {
      assert.deepEqual(res.body, sample.response);
    }
  });
}
