'use strict';

/**
 * Privacy lives here and nowhere else.
 *
 * Every tool receives a `caller` built by `resolveCaller` and must pass any student id
 * through `requireStudent` (or `pickStudent`) before reading or writing that student.
 *
 *   teen   -> only themselves
 *   parent -> only their own children
 *   coach  -> only students assigned to them
 *
 * A link counts only when BOTH files agree (e.g. parents.json lists the child AND
 * students.json lists the parent). Today they always agree; if a future edit breaks
 * one side, access fails closed instead of open.
 */

const { db } = require('../store/data');
const { forbidden, notFound, clarify } = require('../lib/errors');

/**
 * @typedef {{ id: string, role: 'teen'|'parent'|'coach', studentIds: Set<string> }} Caller
 */

/**
 * Turns the authenticated identity into the set of students it may act for.
 * The id must exist in the file for its claimed role: "P001" calling as a teen is refused.
 * @param {string} callerId exact id from the logged-in app (not normalised: it is not model input)
 * @param {string} role
 * @returns {Caller}
 */
function resolveCaller(callerId, role) {
  let studentIds = null;

  if (role === 'teen' && db.students.has(callerId)) {
    studentIds = [callerId];
  } else if (role === 'parent' && db.parents.has(callerId)) {
    studentIds = db.parents
      .get(callerId)
      .student_ids.filter((sid) => db.students.get(sid)?.parent_ids.includes(callerId));
  } else if (role === 'coach' && db.coaches.has(callerId)) {
    studentIds = db.coaches
      .get(callerId)
      .student_ids.filter((sid) => db.students.get(sid)?.coach_id === callerId);
  }

  if (!studentIds) throw forbidden(`No ${role} account with id "${callerId}". The request cannot be made for this caller.`);
  return { id: callerId, role, studentIds: new Set(studentIds) };
}

/**
 * Returns the student record if the caller may act for it.
 * Unknown id -> not_found; someone else's student -> forbidden (with no details about them).
 * @param {Caller} caller
 * @param {string} studentId already normalised
 */
function requireStudent(caller, studentId) {
  const student = db.students.get(studentId);
  if (!student) throw notFound(`No student with id "${studentId}". Call list_students to see valid ids.`);
  if (!caller.studentIds.has(studentId)) {
    throw forbidden(`You can only access students linked to your account. "${studentId}" is not one of them.`);
  }
  return student;
}

/**
 * Like `requireStudent`, but `student_id` may be omitted when the answer is obvious:
 * a teen means themselves; a parent or coach with exactly one student means that one.
 * With several possible students the model must ask the user which one.
 * @param {Caller} caller
 * @param {string|undefined} studentId
 */
function pickStudent(caller, studentId) {
  if (studentId) return requireStudent(caller, studentId);
  const ids = [...caller.studentIds];
  if (ids.length === 1) return requireStudent(caller, ids[0]);
  if (ids.length === 0) throw notFound('There are no students linked to your account.');
  const options = ids.map((id) => `${id} (${db.students.get(id).name})`).join(', ');
  throw clarify(`Which student? Pass student_id. Students you can act for: ${options}.`);
}

module.exports = { resolveCaller, requireStudent, pickStudent };
