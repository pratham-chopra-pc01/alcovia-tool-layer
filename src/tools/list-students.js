'use strict';

const { db, foldName } = require('../store/data');
const { textArg, ERRORS_NOTE, studentView } = require('./shared');

module.exports = {
  name: 'list_students',
  description:
    'List the students the current user can act for: a teen sees only themselves, a parent their own children, a coach their assigned students. ' +
    'Call this first to turn a name ("Kabir", "my daughter") into a student_id. Optional "name" filters by case-insensitive partial match on the full name. ' +
    'An empty list means no student linked to this user matches; never guess an id instead. If several match, ask the user which one. ' +
    'Returns { students: [{ student_id, name, grade, coach_id, status }] }; status "paused" means the programme is on hold. ' + ERRORS_NOTE,
  schema: {
    type: 'object',
    properties: { name: textArg(100, 'Part of the student\'s name, e.g. "Tara".') },
    additionalProperties: false,
  },

  /** Only the caller's own students are ever searched, so a name cannot reach another family. */
  handler(caller, { name }) {
    const needle = name ? foldName(name) : null;
    const students = [...caller.studentIds]
      .map((id) => db.students.get(id))
      .filter((s) => !needle || foldName(s.name).includes(needle))
      .sort((a, b) => a.student_id.localeCompare(b.student_id))
      .map(studentView);
    return { students };
  },
};
