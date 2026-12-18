'use strict';

const { db } = require('../store/data');
const { faqLimit } = require('../config');
const { textArg, ERRORS_NOTE } = require('./shared');

// ponytail: keyword scorer over ~22 FAQs; switch to minisearch if the FAQ set grows past a few hundred.

const STOPWORDS = new Set(
  ('a an the is are am was were be been do does did i im my me we our you your can could how what whats when where why who ' +
    'which to of in on for at by with and or it its this that there any get have has will would should please tell about if ' +
    'us they them he she his her so as from')
    .split(' '),
);

/** Lower-case words minus stopwords, with a tiny suffix stemmer ("rescheduling" ~ "reschedule"). */
const tokens = (s) =>
  String(s)
    .toLowerCase()
    .replace(/'/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s|e)$/, '') : w));

/**
 * Scores an FAQ against the query words: a word in the question counts 3, in the answer 1.
 * An entry qualifies only with a question-word match or two answer-word matches, so a
 * query no FAQ covers returns nothing rather than the "least bad" entry.
 */
function scoreFaq(faq, queryWords) {
  const q = new Set(tokens(faq.question));
  const a = new Set(tokens(faq.answer));
  const inQuestion = queryWords.filter((w) => q.has(w)).length;
  const inAnswer = queryWords.filter((w) => a.has(w)).length;
  return inQuestion > 0 || inAnswer > 1 ? inQuestion * 3 + inAnswer : 0;
}

/** Staff-only FAQs (audience "internal", e.g. discount limits) are for coaches only; unknown audiences fail closed. */
const canSee = (faq, role) => faq.audience === 'all' || (faq.audience === 'internal' && role === 'coach');

module.exports = {
  name: 'search_faqs',
  description:
    'Search the programme FAQs (policies, fees, refunds, rescheduling rules, session length, holidays, support). ' +
    `Pass the user's question as "query". Results are best match first, at most ${faqLimit}, each with updated_at. ` +
    'Answer only from the returned answers. An empty list means no FAQ covers it: say you do not know and suggest asking the coach; do not answer from memory. ' +
    ERRORS_NOTE,
  schema: {
    type: 'object',
    required: ['query'],
    properties: { query: textArg(200, 'The question in plain words, e.g. "how long is a mentor session".') },
    additionalProperties: false,
  },

  handler(caller, { query }) {
    const words = [...new Set(tokens(query))];
    const scored = db.faqs
      .filter((f) => canSee(f, caller.role))
      .map((f) => ({ f, score: scoreFaq(f, words) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || b.f.updated_at.localeCompare(a.f.updated_at));
    // Keep only entries close to the best match: one shared word ("session") is not relevance.
    const results = scored
      .filter((r) => r.score * 2 >= scored[0].score)
      .slice(0, faqLimit)
      .map(({ f }) => ({ faq_id: f.faq_id, question: f.question, answer: f.answer, updated_at: f.updated_at }));
    return { results };
  },
};
