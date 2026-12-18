'use strict';

/**
 * Pieces every tool shares: argument schema fragments, the error guide appended to each
 * description, output views, and id generation.
 *
 * Views are allowlists. A tool never returns a stored record as-is, so fields such as
 * phone, email, internal_note, mentor_id and logged_by cannot leak by accident.
 */

const { db } = require('../store/data');

// ---------------------------------------------------------------- schema fragments

const studentIdArg = {
  type: 'string',
  minLength: 1,
  maxLength: 20,
  description:
    'Student id, e.g. "ST001". Optional when the caller has exactly one student (a teen always does). Get ids from list_students; never guess one from a name.',
};

/** A YYYY-MM-DD date; ajv-formats rejects impossible dates such as 2026-02-30. */
const dateArg = (what) => ({ type: 'string', format: 'date', description: `${what} (YYYY-MM-DD, inclusive).` });

/** Free text. Strings are trimmed before validation, so minLength 1 also rejects "   ". */
const textArg = (max, description) => ({ type: 'string', minLength: 1, maxLength: max, description });

/** Appended to every description so the model knows how to react to each error code. */
const ERRORS_NOTE =
  'Errors: forbidden = the student or session is not linked to this caller (do not retry with other ids); ' +
  'not_found = the id does not exist or there is no such record; invalid_request = fix the arguments as the message says; ' +
  'needs_clarification = ask the user the question in the message.';

// ---------------------------------------------------------------- views

const studentView = (s) => ({ student_id: s.student_id, name: s.name, grade: s.grade, coach_id: s.coach_id, status: s.status });

/**
 * A past session still marked "scheduled" (S006) was never closed out. "scheduled" would be
 * wrong and "completed" a guess, so it is reported as "unconfirmed".
 */
const sessionStatus = (s) => (s.status === 'scheduled' && s.startMs <= db.now.getTime() ? 'unconfirmed' : s.status);

const sessionView = (s) => ({
  session_id: s.session_id,
  student_id: s.student_id,
  type: s.type,
  mentor_name: s.mentor_name,
  start: s.start,
  duration_min: s.duration_min,
  status: sessionStatus(s),
  summary: s.summary,
});

// ---------------------------------------------------------------- ids

/**
 * Next sequential id for an action type, e.g. "T-0001". Counted from the action log, so
 * ids restart after /reset and never repeat within a run.
 * @param {string} prefix
 * @param {string} tool
 */
const nextId = (prefix, tool) =>
  `${prefix}-${String(db.actions.filter((a) => a.tool === tool).length + 1).padStart(4, '0')}`;

module.exports = { studentIdArg, dateArg, textArg, ERRORS_NOTE, studentView, sessionView, nextId };
