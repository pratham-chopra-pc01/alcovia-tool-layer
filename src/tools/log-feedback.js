'use strict';

const { recordAction } = require('../store/data');
const { pickStudent } = require('../auth/access');
const { studentIdArg, textArg, ERRORS_NOTE, nextId } = require('./shared');

module.exports = {
  name: 'log_feedback',
  description:
    'Record feedback or a complaint about the programme for a student (a session, a mentor, a workshop, the app). ' +
    'Use the user\'s own words in "text". Only records it; if the user needs something done, also call escalate_to_coach. ' +
    'Returns { feedback: { feedback_id, student_id } }. ' + ERRORS_NOTE,
  schema: {
    type: 'object',
    required: ['text'],
    properties: { student_id: studentIdArg, text: textArg(2000, "The feedback, in the user's words.") },
    additionalProperties: false,
  },

  handler(caller, { student_id, text }) {
    const student = pickStudent(caller, student_id);
    const feedback = { feedback_id: nextId('FB', 'log_feedback'), student_id: student.student_id };
    recordAction({ tool: 'log_feedback', caller_id: caller.id, role: caller.role, ...feedback, text });
    return { feedback };
  },
};
