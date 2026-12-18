'use strict';

/**
 * Loads the JSON dataset, cleans it once, and holds it in memory.
 *
 * Every data quirk is fixed here, at load time, so the tools only ever see clean
 * records. Each fix names the record that needed it (see README "What I found").
 *
 * State lives in memory; `reset()` rebuilds it from the files and clears the action
 * log. A restart is a reset, which keeps the log and the in-memory state in step.
 */

const fs = require('node:fs');
const path = require('node:path');
const { parseDateTime, toIST, normaliseDate } = require('./time');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const LOG_PATH = process.env.ACTIONS_LOG || path.join(__dirname, '..', 'actions_log.jsonl');

/** The single source of truth. Mutated in place so every module sees the same object. */
const db = {};

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));

/** "st003 " -> "ST003". IDs arrive with stray case and whitespace (progress log L010). */
const normaliseId = (id) => String(id ?? '').trim().toUpperCase();

/** " aarav khanna" -> "Aarav Khanna" (ST011). Only all-lowercase names are re-cased, so "D'Souza" survives. */
function normaliseName(name) {
  const trimmed = String(name).trim().replace(/\s+/g, ' ');
  if (trimmed !== trimmed.toLowerCase()) return trimmed;
  return trimmed.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

/** Lower-case, accent-free, single-spaced: used for name matching only. */
const foldName = (name) =>
  String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');

/** Keeps the first record per id. S057 appears twice in sessions.json. */
function dedupe(records, key) {
  const seen = new Map();
  for (const r of records) {
    if (seen.has(r[key])) console.warn(`[data] duplicate ${key} ${r[key]} dropped`);
    else seen.set(r[key], r);
  }
  return [...seen.values()];
}

function cleanSessions(raw) {
  const sessions = [];
  for (const s of dedupe(raw, 'session_id')) {
    const start = parseDateTime(s.start);
    if (!start) {
      console.warn(`[data] session ${s.session_id} has unreadable start "${s.start}"; skipped`);
      continue;
    }
    sessions.push({
      ...s,
      student_id: normaliseId(s.student_id),
      // S007/S008 are stored in UTC ("Z"). Comparing those as strings puts S007 in the past
      // when it is really today 11:30 IST, so every start becomes a real IST timestamp.
      start: toIST(start),
      startMs: start.getTime(),
      // "" and null both mean "no family summary yet" (S011, every upcoming session).
      summary: s.summary_for_family ? s.summary_for_family : null,
    });
  }
  return sessions;
}

function cleanProgress(raw) {
  const entries = [];
  for (const e of raw) {
    const date = normaliseDate(e.date); // L006, L023, L042 use DD/MM/YYYY
    if (!date) {
      console.warn(`[data] progress ${e.log_id} has unreadable date "${e.date}"; skipped`);
      continue;
    }
    entries.push({ ...e, student_id: normaliseId(e.student_id), date }); // L010 has "st003"
  }
  return entries;
}

/**
 * FAQs repeat questions with different answers (F002 vs F017 on rescheduling,
 * F003 vs F018 on refunds). Only the newest version of a question is kept: returning
 * a superseded policy would be a wrong answer presented as right.
 */
function latestFaqs(raw) {
  const key = (q) => q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const newest = new Map();
  for (const f of raw) {
    const k = key(f.question);
    if (!newest.has(k) || f.updated_at > newest.get(k).updated_at) newest.set(k, f);
  }
  return [...newest.values()];
}

/** Builds a fresh, cleaned dataset from disk. */
function load() {
  const students = readJson('students.json').map((s) => ({
    ...s,
    student_id: normaliseId(s.student_id),
    name: normaliseName(s.name),
    coach_id: normaliseId(s.coach_id),
    parent_ids: s.parent_ids.map(normaliseId),
  }));
  const parents = readJson('parents.json').map((p) => ({
    ...p,
    parent_id: normaliseId(p.parent_id),
    student_ids: p.student_ids.map(normaliseId),
  }));
  const coaches = readJson('coaches.json').map((c) => ({
    ...c,
    coach_id: normaliseId(c.coach_id),
    student_ids: c.student_ids.map(normaliseId),
  }));
  const roadmaps = readJson('roadmaps.json').map((r) => ({ ...r, student_id: normaliseId(r.student_id) }));

  const now = parseDateTime(readJson('meta.json').now);
  if (!now) throw new Error('meta.json "now" is not a valid date-time');

  return {
    now, // the only clock the service uses
    students: new Map(students.map((s) => [s.student_id, s])),
    parents: new Map(parents.map((p) => [p.parent_id, p])),
    coaches: new Map(coaches.map((c) => [c.coach_id, c])),
    roadmaps: new Map(roadmaps.map((r) => [r.student_id, r])),
    sessions: cleanSessions(readJson('sessions.json')),
    progress: cleanProgress(readJson('progress_logs.json')),
    faqs: latestFaqs(readJson('faqs.json')),
    actions: [], // successful actions, mirrored to the log file
  };
}

/** Restores the original dataset and empties the action log. */
function reset() {
  const fresh = load();
  for (const key of Object.keys(db)) delete db[key];
  Object.assign(db, fresh);
  fs.writeFileSync(LOG_PATH, '');
}

/**
 * Records a successful action: appends one JSON line to the log, then keeps it in memory.
 * Written synchronously so the log is on disk before the caller is told "ok".
 * @param {object} entry
 */
function recordAction(entry) {
  const line = { at: db.now.toISOString(), ...entry };
  fs.appendFileSync(LOG_PATH, JSON.stringify(line) + '\n');
  db.actions.push(line);
}

reset();

module.exports = { db, reset, recordAction, normaliseId, foldName, LOG_PATH };
