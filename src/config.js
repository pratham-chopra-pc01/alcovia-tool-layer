'use strict';

/**
 * Every setting and policy number in one place.
 * Environment variables cover what differs between machines; policy is code, reviewed like code.
 */

const path = require('node:path');

const ROOT = path.join(__dirname, '..');

module.exports = {
  port: Number(process.env.PORT) || 3000,
  dataDir: process.env.DATA_DIR || path.join(ROOT, 'data'),
  actionsLog: process.env.ACTIONS_LOG || path.join(ROOT, 'actions_log.jsonl'),

  /** Tool calls are small; anything bigger is refused before parsing. */
  bodyLimit: '10kb',

  /** Most FAQ results returned for one query. */
  faqLimit: 5,

  /**
   * Rescheduling policy. 12 h notice and 3 per month come from FAQ F017 (the newer of the
   * two conflicting reschedule FAQs); the winter break comes from F016. The hours window and
   * the 90-day horizon are NOT in the data: they are assumptions, listed in the README.
   */
  reschedule: {
    minNoticeHours: 12,
    maxPerMonth: 3,
    maxDaysAhead: 90,
    dayStartMinutes: 8 * 60, // a session may start at 08:00 IST at the earliest...
    dayEndMinutes: 21 * 60, //  ...and must end by 21:00 IST
    winterBreak: { from: { month: 12, day: 30 }, to: { month: 1, day: 3 } }, // inclusive
  },
};
