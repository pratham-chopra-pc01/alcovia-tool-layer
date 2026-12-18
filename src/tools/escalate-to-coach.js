'use strict';

const { db, recordAction } = require('../store/data');
const { pickStudent } = require('../auth/access');
const { notFound } = require('../lib/errors');
const { studentIdArg, textArg, ERRORS_NOTE, nextId } = require('./shared');

module.exports = {
  name: 'escalate_to_coach',
  description:
    "Create a task for the student's coach when something needs a human: a mentor change, a complaint that needs action, a wellbeing worry, " +
    'a reschedule this tool refused, or anything you cannot resolve. Sends nothing by itself; the coach sees it in their task list. ' +
    'reason: a short snake_case label such as mentor_change, schedule_issue, wellbeing_concern, complaint, billing or other. ' +
    'summary: what happened and what the user wants, in full sentences, so the coach does not need to ask again. ' +
    'Returns { task: { task_id, student_id, coach_id, reason } }. ' + ERRORS_NOTE,
  schema: {
    type: 'object',
    required: ['reason', 'summary'],
    properties: {
      student_id: studentIdArg,
      reason: textArg(60, 'Short label, e.g. "mentor_change".'),
      summary: textArg(2000, 'What the coach needs to know and do.'),
    },
    additionalProperties: false,
  },

  /** Allowed for paused students too: that is exactly when a family needs a human. */
  handler(caller, { student_id, reason, summary }) {
    const student = pickStudent(caller, student_id);
    const coach = db.coaches.get(student.coach_id);
    if (!coach) throw notFound(`${student.name} has no coach assigned, so there is no one to escalate to. Contact Alcovia support.`);
    const task = {
      task_id: nextId('T', 'escalate_to_coach'),
      student_id: student.student_id,
      coach_id: coach.coach_id, // always the student's own coach; the schema has no way to pick another
      reason,
    };
    recordAction({ tool: 'escalate_to_coach', caller_id: caller.id, role: caller.role, ...task, summary });
    return { task };
  },
};
