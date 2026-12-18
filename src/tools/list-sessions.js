'use strict';

const { db } = require('../store/data');
const { pickStudent } = require('../auth/access');
const { studentIdArg, ERRORS_NOTE, sessionView } = require('./shared');

const byStart = (a, b) => a.startMs - b.startMs || a.session_id.localeCompare(b.session_id);

module.exports = {
  name: 'list_sessions',
  description:
    "List a student's mentor sessions, earliest first. Times are ISO 8601 in IST (+05:30). " +
    'status "upcoming" = scheduled sessions that have not started yet (use for "when is my next session?": the first item is the next one; an empty list means none is booked). ' +
    'status "past" = sessions whose start time has passed. Omit status for all sessions, including cancelled ones. ' +
    'Each session status is scheduled, completed, cancelled, or unconfirmed (in the past but never marked completed or cancelled: do not say it happened). ' +
    'summary is the note shared with the family, or null. ' + ERRORS_NOTE,
  schema: {
    type: 'object',
    properties: {
      student_id: studentIdArg,
      status: { enum: ['upcoming', 'past'], description: 'Optional filter: "upcoming" or "past". Omit for all sessions.' },
    },
    additionalProperties: false,
  },

  /**
   * Upcoming/past is decided by start time against "now", not by the stored status:
   * S006 is still "scheduled" but happened on 15 Dec. Cancelled sessions are never upcoming.
   */
  handler(caller, { student_id, status }) {
    const student = pickStudent(caller, student_id);
    const now = db.now.getTime();
    const sessions = db.sessions
      .filter((s) => s.student_id === student.student_id)
      .filter((s) => {
        if (status === 'upcoming') return s.startMs > now && s.status === 'scheduled';
        if (status === 'past') return s.startMs <= now;
        return true;
      })
      .sort(byStart)
      .map(sessionView);
    return { sessions };
  },
};
