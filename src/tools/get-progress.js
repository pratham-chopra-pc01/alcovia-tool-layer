'use strict';

const { db } = require('../store/data');
const { pickStudent } = require('../auth/access');
const { invalid } = require('../lib/errors');
const { studentIdArg, dateArg, ERRORS_NOTE } = require('./shared');

module.exports = {
  name: 'get_progress',
  description:
    "Get a student's progress log entries written by their coach, sorted by date (earliest first). " +
    '"from" and "to" are optional inclusive dates (YYYY-MM-DD); omit both for the whole history. ' +
    'An empty list means nothing was logged in that range: say so, do not infer progress. ' + ERRORS_NOTE,
  schema: {
    type: 'object',
    properties: { student_id: studentIdArg, from: dateArg('Earliest date'), to: dateArg('Latest date') },
    additionalProperties: false,
  },

  /** Dates are normalised to YYYY-MM-DD at load, so plain string comparison is a correct date comparison. */
  handler(caller, { student_id, from, to }) {
    if (from && to && from > to) throw invalid(`"from" (${from}) is after "to" (${to}).`);
    const student = pickStudent(caller, student_id);
    const entries = db.progress
      .filter((e) => e.student_id === student.student_id && (!from || e.date >= from) && (!to || e.date <= to))
      .sort((a, b) => a.date.localeCompare(b.date) || a.log_id.localeCompare(b.log_id))
      .map((e) => ({ log_id: e.log_id, student_id: e.student_id, date: e.date, text: e.text }));
    return { entries };
  },
};
