'use strict';

/**
 * The eight tools. Each entry is { description, schema, handler }:
 *   - description + schema are published by GET /tools for the model to read;
 *   - the schema is also what validates incoming args (see validate.js);
 *   - handler(caller, args) returns `data` or throws a ToolError.
 *
 * Handlers never decide privacy themselves: they call requireStudent/pickStudent.
 * Handlers never return raw records: every response is built from an explicit list of
 * fields, so phones, emails, internal notes and mentor ids cannot leak by accident.
 */

const { db, recordAction, foldName } = require('./data');
const { resolveCaller, requireStudent, pickStudent } = require('./auth');
const { ajv, parseEnvelope, parseArgs } = require('./validate');
const { notFound, invalid } = require('./errors');
const { HOUR_MS, DAY_MS, parseDateTime, toIST, istParts } = require('./time');

// ---------------------------------------------------------------- policy constants

/**
 * Rescheduling policy. 12 h / 3 per month come from FAQ F017 (the newer of the two
 * conflicting reschedule FAQs). The winter break comes from F016. The hours window and
 * the 90-day horizon are not in the data: they are assumptions, listed in the README.
 */
const RESCHEDULE = {
  minNoticeHours: 12,
  maxPerMonth: 3,
  maxDaysAhead: 90,
  dayStartMinutes: 8 * 60, // a session may start at 08:00 IST at the earliest...
  dayEndMinutes: 21 * 60, //  ...and must end by 21:00 IST
};

const FAQ_LIMIT = 5;

// ---------------------------------------------------------------- shared schema parts

const studentIdArg = {
  type: 'string',
  minLength: 1,
  maxLength: 20,
  description:
    'Student id, e.g. "ST001". Optional when the caller has exactly one student (a teen always does). Get ids from list_students; never guess one from a name.',
};
const requiredStudentIdArg = { ...studentIdArg, description: 'Student id, e.g. "ST001". Get it from list_students; never guess one from a name.' };
const dateArg = (what) => ({ type: 'string', format: 'date', description: `${what} (YYYY-MM-DD, inclusive).` });
const text = (max, description) => ({ type: 'string', minLength: 1, maxLength: max, description });

const ERRORS_NOTE =
  'Errors: forbidden = the student or session is not linked to this caller (do not retry with other ids); ' +
  'not_found = the id does not exist or there is no such record; invalid_request = fix the arguments as the message says; ' +
  'needs_clarification = ask the user the question in the message.';

// ---------------------------------------------------------------- views (output allowlists)

const studentView = (s) => ({ student_id: s.student_id, name: s.name, grade: s.grade, coach_id: s.coach_id, status: s.status });

/**
 * A past session still marked "scheduled" (S006) was never closed out. Reporting it as
 * "scheduled" would be wrong, and calling it "completed" would be a guess, so it is
 * reported as "unconfirmed".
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

const byStart = (a, b) => a.startMs - b.startMs || a.session_id.localeCompare(b.session_id);

// ---------------------------------------------------------------- FAQ search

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

// ---------------------------------------------------------------- reschedule checks

const isWinterBreak = ({ month, day }) => (month === 12 && day >= 30) || (month === 1 && day <= 3);
const overlaps = (aStart, aMin, bStart, bMin) => aStart < bStart + bMin * 60000 && bStart < aStart + aMin * 60000;

/**
 * Every reason a reschedule must not happen, checked in the order a person would ask.
 * Throws on the first failure; returns the new start Date when all pass.
 */
function checkReschedule(session, student, newDatetime) {
  const now = db.now.getTime();
  const noticeMs = RESCHEDULE.minNoticeHours * HOUR_MS;

  if (student.status !== 'active') {
    throw invalid(`${student.name}'s programme is ${student.status}; sessions cannot be rescheduled. Use escalate_to_coach instead.`);
  }
  if (session.status !== 'scheduled') throw invalid(`Session ${session.session_id} is ${session.status} and cannot be rescheduled.`);
  if (session.startMs <= now) throw invalid(`Session ${session.session_id} was due at ${session.start}, which has already passed.`);
  if (session.startMs - now < noticeMs) {
    throw invalid(`Session ${session.session_id} starts at ${session.start}: less than ${RESCHEDULE.minNoticeHours} hours away, so it can no longer be rescheduled. Use escalate_to_coach if it is urgent.`);
  }

  const next = parseDateTime(newDatetime);
  if (!next) throw invalid('"new_datetime" is not a valid date-time.');
  const nextMs = next.getTime();
  const nextEndMs = nextMs + session.duration_min * 60000;
  const at = toIST(next);

  if (nextMs === session.startMs) throw invalid(`Session ${session.session_id} is already at ${session.start}. Nothing to change.`);
  if (nextMs <= now) throw invalid(`New time ${at} is in the past. Current time is ${toIST(db.now)}.`);
  if (nextMs - now < noticeMs) throw invalid(`New time ${at} is less than ${RESCHEDULE.minNoticeHours} hours away. Pick a later time.`);
  if (nextMs - now > RESCHEDULE.maxDaysAhead * DAY_MS) throw invalid(`New time ${at} is more than ${RESCHEDULE.maxDaysAhead} days away. Pick an earlier date.`);

  const startParts = istParts(next);
  const endParts = istParts(new Date(nextEndMs));
  if (isWinterBreak(startParts) || isWinterBreak(endParts)) {
    throw invalid(`New time ${at} falls in the winter break (30 December - 3 January) when no sessions run.`);
  }
  if (
    startParts.ymd !== endParts.ymd ||
    startParts.minutes < RESCHEDULE.dayStartMinutes ||
    endParts.minutes > RESCHEDULE.dayEndMinutes
  ) {
    throw invalid(`Sessions must run between 08:00 and 21:00 IST; a ${session.duration_min}-minute session at ${at} does not.`);
  }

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

  const month = istParts(db.now);
  const usedThisMonth = db.actions.filter((a) => {
    if (a.tool !== 'reschedule_session' || a.student_id !== session.student_id) return false;
    const p = istParts(new Date(a.at));
    return p.year === month.year && p.month === month.month;
  }).length;
  if (usedThisMonth >= RESCHEDULE.maxPerMonth) {
    throw invalid(`${student.name} has already rescheduled ${usedThisMonth} sessions this month; the limit is ${RESCHEDULE.maxPerMonth}.`);
  }

  return next;
}

// ---------------------------------------------------------------- the tools

const TOOLS = new Map(
  Object.entries({
    list_students: {
      description:
        'List the students the current user can act for: a teen sees only themselves, a parent their own children, a coach their assigned students. ' +
        'Call this first to turn a name ("Kabir", "my daughter") into a student_id. Optional "name" filters by case-insensitive partial match on the full name. ' +
        'An empty list means no student linked to this user matches; never guess an id instead. If several match, ask the user which one. ' +
        'Returns { students: [{ student_id, name, grade, coach_id, status }] }; status "paused" means the programme is on hold. ' + ERRORS_NOTE,
      schema: {
        type: 'object',
        properties: { name: text(100, 'Part of the student\'s name, e.g. "Tara".') },
        additionalProperties: false,
      },
      handler(caller, { name }) {
        const needle = name ? foldName(name) : null;
        const students = [...caller.studentIds]
          .map((id) => db.students.get(id))
          .filter((s) => !needle || foldName(s.name).includes(needle))
          .sort((a, b) => a.student_id.localeCompare(b.student_id))
          .map(studentView);
        return { students };
      },
    },

    get_roadmap: {
      description:
        "Get a student's roadmap: their goals and each goal's milestones with status (done, in_progress, not_started) and due_date (YYYY-MM-DD). " +
        'Use for "what is left on the roadmap?" or "how is the capstone going?". updated_at is when the roadmap was last edited; it can lag behind recent progress. ' +
        'not_found means the student has no roadmap yet: say so, do not invent goals. ' + ERRORS_NOTE,
      schema: { type: 'object', properties: { student_id: studentIdArg }, additionalProperties: false },
      handler(caller, { student_id }) {
        const student = pickStudent(caller, student_id);
        const roadmap = db.roadmaps.get(student.student_id);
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
    },

    list_sessions: {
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
    },

    get_progress: {
      description:
        "Get a student's progress log entries written by their coach, sorted by date (earliest first). " +
        '"from" and "to" are optional inclusive dates (YYYY-MM-DD); omit both for the whole history. ' +
        'An empty list means nothing was logged in that range: say so, do not infer progress. ' + ERRORS_NOTE,
      schema: {
        type: 'object',
        properties: { student_id: studentIdArg, from: dateArg('Earliest date'), to: dateArg('Latest date') },
        additionalProperties: false,
      },
      handler(caller, { student_id, from, to }) {
        if (from && to && from > to) throw invalid(`"from" (${from}) is after "to" (${to}).`);
        const student = pickStudent(caller, student_id);
        const entries = db.progress
          .filter((e) => e.student_id === student.student_id && (!from || e.date >= from) && (!to || e.date <= to))
          .sort((a, b) => a.date.localeCompare(b.date) || a.log_id.localeCompare(b.log_id))
          .map((e) => ({ log_id: e.log_id, student_id: e.student_id, date: e.date, text: e.text }));
        return { entries };
      },
    },

    search_faqs: {
      description:
        'Search the programme FAQs (policies, fees, refunds, rescheduling rules, session length, holidays, support). ' +
        'Pass the user\'s question as "query". Results are best match first, at most 5, each with updated_at. ' +
        'Answer only from the returned answers. An empty list means no FAQ covers it: say you do not know and suggest asking the coach; do not answer from memory. ' +
        ERRORS_NOTE,
      schema: {
        type: 'object',
        required: ['query'],
        properties: { query: text(200, 'The question in plain words, e.g. "how long is a mentor session".') },
        additionalProperties: false,
      },
      handler(caller, { query }) {
        const words = [...new Set(tokens(query))];
        // Staff-only FAQs (audience "internal", e.g. discount limits) are for coaches only.
        const visible = db.faqs.filter((f) => f.audience === 'all' || (f.audience === 'internal' && caller.role === 'coach'));
        const scored = visible
          .map((f) => ({ f, score: scoreFaq(f, words) }))
          .filter((r) => r.score > 0)
          .sort((a, b) => b.score - a.score || b.f.updated_at.localeCompare(a.f.updated_at));
        // Keep only entries close to the best match: one shared word ("session") is not relevance.
        const results = scored
          .filter((r) => r.score * 2 >= scored[0].score)
          .slice(0, FAQ_LIMIT)
          .map(({ f }) => ({ faq_id: f.faq_id, question: f.question, answer: f.answer, updated_at: f.updated_at }));
        return { results };
      },
    },

    reschedule_session: {
      description:
        'Move one upcoming session to a new time. This changes a real family\'s calendar: only call it after the user has confirmed the exact new date and time. ' +
        'Get session_id from list_sessions (status "upcoming"). new_datetime must include seconds and an offset, e.g. "2026-12-28T17:30:00+05:30"; convert phrases like "next Monday 5pm" yourself and confirm them with the user. ' +
        `Refused (invalid_request, with the reason) when: the session is cancelled, completed or already started; it starts in under ${RESCHEDULE.minNoticeHours} hours; ` +
        `the new time is in the past, under ${RESCHEDULE.minNoticeHours} hours away or over ${RESCHEDULE.maxDaysAhead} days away; it falls in the winter break (30 Dec - 3 Jan); ` +
        'it is outside 08:00-21:00 IST; it clashes with another of the student\'s sessions or the mentor is busy; ' +
        `the student already rescheduled ${RESCHEDULE.maxPerMonth} sessions this month; or the programme is paused. Do not retry a refusal with the same time. ` +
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
    },

    escalate_to_coach: {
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
          reason: text(60, 'Short label, e.g. "mentor_change".'),
          summary: text(2000, 'What the coach needs to know and do.'),
        },
        additionalProperties: false,
      },
      handler(caller, { student_id, reason, summary }) {
        const student = pickStudent(caller, student_id);
        const coach = db.coaches.get(student.coach_id);
        if (!coach) throw notFound(`${student.name} has no coach assigned, so there is no one to escalate to. Contact Alcovia support.`);
        const task = {
          task_id: `T-${String(db.actions.filter((a) => a.tool === 'escalate_to_coach').length + 1).padStart(4, '0')}`,
          student_id: student.student_id,
          coach_id: coach.coach_id, // always the student's own coach, never one chosen by the caller
          reason,
        };
        recordAction({ tool: 'escalate_to_coach', caller_id: caller.id, role: caller.role, ...task, summary });
        return { task };
      },
    },

    log_feedback: {
      description:
        'Record feedback or a complaint about the programme for a student (a session, a mentor, a workshop, the app). ' +
        'Use the user\'s own words in "text". Only records it; if the user needs something done, also call escalate_to_coach. ' +
        'Returns { feedback: { feedback_id, student_id } }. ' + ERRORS_NOTE,
      schema: {
        type: 'object',
        required: ['text'],
        properties: { student_id: studentIdArg, text: text(2000, 'The feedback, in the user\'s words.') },
        additionalProperties: false,
      },
      handler(caller, { student_id, text: body }) {
        const student = pickStudent(caller, student_id);
        const feedback = {
          feedback_id: `FB-${String(db.actions.filter((a) => a.tool === 'log_feedback').length + 1).padStart(4, '0')}`,
          student_id: student.student_id,
        };
        recordAction({ tool: 'log_feedback', caller_id: caller.id, role: caller.role, ...feedback, text: body });
        return { feedback };
      },
    },
  }),
);

for (const tool of TOOLS.values()) tool.validate = ajv.compile(tool.schema);

/** What GET /tools returns: name, description and JSON schema of each tool. */
const catalog = () =>
  [...TOOLS].map(([name, t]) => ({ name, description: t.description, input_schema: t.schema }));

/**
 * The one path every tool call takes:
 * known tool -> valid envelope -> real caller -> valid args -> handler.
 * @param {string} name
 * @param {unknown} body
 */
function runTool(name, body) {
  const tool = TOOLS.get(name);
  if (!tool) throw notFound(`Unknown tool "${name}". Available tools: ${[...TOOLS.keys()].join(', ')}.`);
  const { callerId, role, args } = parseEnvelope(body);
  const caller = resolveCaller(callerId, role);
  return tool.handler(caller, parseArgs(tool.validate, args));
}

module.exports = { runTool, catalog, RESCHEDULE };
