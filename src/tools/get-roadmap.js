'use strict';

const { db } = require('../store/data');
const { pickStudent } = require('../auth/access');
const { notFound } = require('../lib/errors');
const { studentIdArg, ERRORS_NOTE } = require('./shared');

module.exports = {
  name: 'get_roadmap',
  description:
    "Get a student's roadmap: their goals and each goal's milestones with status (done, in_progress, not_started) and due_date (YYYY-MM-DD). " +
    'Use for "what is left on the roadmap?" or "how is the capstone going?". updated_at is when the roadmap was last edited; it can lag behind recent progress. ' +
    'not_found means the student has no roadmap yet: say so, do not invent goals. ' + ERRORS_NOTE,
  schema: { type: 'object', properties: { student_id: studentIdArg }, additionalProperties: false },

  handler(caller, { student_id }) {
    const student = pickStudent(caller, student_id);
    const roadmap = db.roadmaps.get(student.student_id);
    // ST015 joined on 14 Dec and has no roadmap: say so rather than return an empty plan.
    if (!roadmap) throw notFound(`${student.name} (${student.student_id}) has no roadmap yet. The coach sets it up after onboarding.`);
    return {
      student_id: student.student_id,
      updated_at: roadmap.updated_at,
      goals: roadmap.goals.map((g) => ({
        goal_id: g.goal_id,
        title: g.title,
        milestones: g.milestones.map((m) => ({ milestone_id: m.milestone_id, title: m.title, status: m.status, due_date: m.due_date })),
      })),
    };
  },
};
