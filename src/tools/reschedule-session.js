'use strict';

const { db, recordAction } = require('../store/data');
const { requireStudent } = require('../auth/access');
const { notFound, invalid } = require('../lib/errors');
const { HOUR_MS, DAY_MS, parseDateTime, toIST, istParts } = require('../lib/time');
const { reschedule: RULES } = require('../config');
const { ERRORS_NOTE, sessionView } = require('./shared');

const { from: BREAK_FROM, to: BREAK_TO } = RULES.winterBreak;

/** True when an IST calendar day falls in the winter break (which wraps the new year). */
const isWinterBreak = ({ month, day }) =>
  (month === BREAK_FROM.month && day >= BREAK_FROM.day) || (month === BREAK_TO.month && day <= BREAK_TO.day);

/** Half-open interval overlap: a session ending at 18:00 does not clash with one starting at 18:00. */
const overlaps = (aStart, aMin, bStart, bMin) => aStart < bStart + bMin * 60000 && bStart < aStart + aMin * 60000;

/** Successful reschedules for a student in the current IST calendar month. */
function reschedulesThisMonth(studentId) {
  const month = istParts(db.now);
  return db.actions.filter((a) => {
    if (a.tool !== 'reschedule_session' || a.student_id !== studentId) return false;
    const p = istParts(new Date(a.at));
    return p.year === month.year && p.month === month.month;
  }).length;
}

/**
 * Every reason a reschedule must not happen, checked in the order a person would ask.
 * Throws on the first failure; returns the new start Date when all pass.
 */
function checkReschedule(session, student, newDatetime) {
  const now = db.now.getTime();
  const noticeMs = RULES.minNoticeHours * HOUR_MS;

  // 1. Is this session movable at all?
  if (student.status !== 'active') {
    throw invalid(`${student.name}'s programme is ${student.status}; sessions cannot be rescheduled. Use escalate_to_coach instead.`);
  }
  if (session.status !== 'scheduled') throw invalid(`Session ${session.session_id} is ${session.status} and cannot be rescheduled.`);
  if (session.startMs <= now) throw invalid(`Session ${session.session_id} was due at ${session.start}, which has already passed.`);
  if (session.startMs - now < noticeMs) {
    throw invalid(`Session ${session.session_id} starts at ${session.start}: less than ${RULES.minNoticeHours} hours away, so it can no longer be rescheduled. Use escalate_to_coach if it is urgent.`);
  }

  // 2. Is the new time sensible?
  const next = parseDateTime(newDatetime);
  if (!next) throw invalid('"new_datetime" is not a valid date-time.');
  const nextMs = next.getTime();
  const at = toIST(next);

  if (nextMs === session.startMs) throw invalid(`Session ${session.session_id} is already at ${session.start}. Nothing to change.`);
  if (nextMs <= now) throw invalid(`New time ${at} is in the past. Current time is ${toIST(db.now)}.`);
  if (nextMs - now < noticeMs) throw invalid(`New time ${at} is less than ${RULES.minNoticeHours} hours away. Pick a later time.`);
  if (nextMs - now > RULES.maxDaysAhead * DAY_MS) throw invalid(`New time ${at} is more than ${RULES.maxDaysAhead} days away. Pick an earlier date.`);

  const start = istParts(next);
  const end = istParts(new Date(nextMs + session.duration_min * 60000));
  if (isWinterBreak(start) || isWinterBreak(end)) {
    throw invalid(`New time ${at} falls in the winter break (30 December - 3 January) when no sessions run.`);
  }
  if (start.ymd !== end.ymd || start.minutes < RULES.dayStartMinutes || end.minutes > RULES.dayEndMinutes) {
    throw invalid(`Sessions must run between 08:00 and 21:00 IST; a ${session.duration_min}-minute session at ${at} does not.`);
  }

  // 3. Is everyone free?
  for (const other of db.sessions) {
    if (other === session || other.status === 'cancelled') continue;
    if (!overlaps(nextMs, session.duration_min, other.startMs, other.duration_min)) continue;
    if (other.student_id === session.student_id) {
      throw invalid(`New time ${at} overlaps ${student.name}'s session ${other.session_id} at ${other.start}.`);
    }
    if (other.mentor_id === session.mentor_id) {
      // Another student's booking: say the mentor is busy, nothing about whom with.
      throw invalid(`${session.mentor_name} is not available at ${at}. Pick another time.`);
    }
  }

  // 4. Is there allowance left this month?
  const used = reschedulesThisMonth(session.student_id);
  if (used >= RULES.maxPerMonth) {
    throw invalid(`${student.name} has already rescheduled ${used} sessions this month; the limit is ${RULES.maxPerMonth}.`);
  }

  return next;
}

module.exports = {
  name: 'reschedule_session',
  description:
    "Move one upcoming session to a new time. This changes a real family's calendar: only call it after the user has confirmed the exact new date and time. " +
    'Get session_id from list_sessions (status "upcoming"). new_datetime must include seconds and an offset, e.g. "2026-12-28T17:30:00+05:30"; convert phrases like "next Monday 5pm" yourself and confirm them with the user. ' +
    `Refused (invalid_request, with the reason) when: the session is cancelled, completed or already started; it starts in under ${RULES.minNoticeHours} hours; ` +
    `the new time is in the past, under ${RULES.minNoticeHours} hours away or over ${RULES.maxDaysAhead} days away; it falls in the winter break (30 Dec - 3 Jan); ` +
    "it is outside 08:00-21:00 IST; it clashes with another of the student's sessions or the mentor is busy; " +
    `the student already rescheduled ${RULES.maxPerMonth} sessions this month; or the programme is paused. Do not retry a refusal with the same time. ` +
    'Returns { session } with the new start. ' + ERRORS_NOTE,
  schema: {
    type: 'object',
    required: ['session_id', 'new_datetime'],
    properties: {
      session_id: { type: 'string', minLength: 1, maxLength: 20, description: 'Session id from list_sessions, e.g. "S005".' },
      new_datetime: { type: 'string', format: 'date-time', description: 'New start time with offset, e.g. "2026-12-28T17:30:00+05:30".' },
    },
    additionalProperties: false,
  },

  /** Validate everything, then change the session, then log. If logging fails, the change is undone. */
  handler(caller, { session_id, new_datetime }) {
    const session = db.sessions.find((s) => s.session_id === session_id);
    if (!session) throw notFound(`No session with id "${session_id}". Call list_sessions to see valid ids.`);
    const student = requireStudent(caller, session.student_id);
    const next = checkReschedule(session, student, new_datetime);

    const previous = { start: session.start, startMs: session.startMs };
    session.start = toIST(next);
    session.startMs = next.getTime();
    try {
      recordAction({
        tool: 'reschedule_session',
        caller_id: caller.id,
        role: caller.role,
        student_id: student.student_id,
        session_id,
        from: previous.start,
        to: session.start,
      });
    } catch (err) {
      Object.assign(session, previous); // not logged = not done
      throw err;
    }
    return { session: sessionView(session) };
  },
};
