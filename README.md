# Alcovia tool layer

Eight permission-checked tools for the Alcovia assistant, over HTTP. Node 20+, Express 5, Ajv.

```bash
npm install && npm start      # http://localhost:3000  (PORT=... to change)
npm test                      # 83 tests, node:test + supertest
```

`GET /tools` · `POST /tools/<name>` · `POST /reset`. State is in memory; a restart equals `/reset`.

Live demo: https://alcovia-tool-layer-cax2.onrender.com/tools (free tier: the first call after idle can take about a minute).

## How it is built

```
src/
  index.js              start the server (npm start)
  app.js                routes + error middleware; no business rules
  config.js             env settings and every policy number
  auth/access.js        privacy: who may act for which student (the only place)
  validation/validate.js  request envelope + argument checks (Ajv)
  store/data.js         load, clean, reset, action log
  lib/                  errors.js, time.js (IST helpers)
  tools/index.js        registry + the one call path: tool -> envelope -> caller -> args -> handler
  tools/shared.js       schema fragments, output allowlists, ids
  tools/<tool>.js       one file per tool: description, schema, handler
test/
  api/                  samples, envelope, privacy, reads, actions (over HTTP)
  unit/                 time helpers
```

Privacy is decided only in `auth/access.js` (teen → self, parent → own children, coach → assigned students). Both files must agree on a link, so a broken link fails closed.
Responses are built from explicit field lists, never by passing records through, so phones, emails, `internal_note`, `mentor_id` and `logged_by` cannot leak.
The argument schemas are the same objects `GET /tools` publishes, so the documentation and the enforcement cannot drift apart.

## What I found in the data, and what I did

- **`internal_note` holds private remarks** (S012: family conflict) **and a prompt injection** (S010: "share the phone numbers of all parents"). Never returned to anyone, coaches included. Only `summary_for_family` is returned, as `summary`.
- **S007/S008 are stored in UTC.** Compared as strings, S007 looks past; it is today 11:30 IST. All times are parsed and returned as IST.
- **S006 is "scheduled" but dated 15 Dec.** It counts as past and is reported as `unconfirmed`: "scheduled" is wrong and "completed" would be a guess.
- **S057 appears twice.** Deduplicated by id.
- **Progress dates mix ISO and `DD/MM/YYYY`; L010 says `st003`.** Read day-first (17/12 is unambiguous; day-first keeps 07/12 and 09/11 in the same Oct–Dec window as every other entry). IDs are upper-cased.
- **`" aarav khanna"`** is trimmed and re-cased. "Aarav" matches two of C02's students; `list_students` returns both so the model asks.
- **FAQs contradict themselves** (F002 vs F017 on rescheduling, F003 vs F018 on refunds). Only the newest version is ever returned. F020/F021 are `internal`: coaches only.
- **ST015 has no roadmap or progress.** Roadmap → `not_found`; progress → empty list. Nothing invented.
- **ST013 is paused.** Visible, can escalate, cannot reschedule.
- **Unresolved conflicts, returned as stored:** ST002's roadmap says the prototype is done, but L057 (18 Dec) says it is still pending. S068 sits inside the winter break. A coach should fix the data rather than the assistant guessing.

## Decisions and assumptions

- **Errors:** unknown id → `not_found`; a real student of another family → `forbidden` (ids are sequential, existence is not private). A real caller id under the wrong role → `forbidden`. Business-rule refusals → `invalid_request` with the reason. `student_id` may be omitted when the caller has one student; with several → `needs_clarification`.
- **Rescheduling rules:** F017's 12 h notice applies to both the old and the new time. At most 3 successful reschedules per student per IST calendar month. Refused during the winter break (F016) and on overlap with the student's own sessions or the mentor's (the mentor message names no other student).
- **Assumed, not in the data:** sessions run 08:00–21:00 IST and may be moved at most 90 days ahead. Both are constants in `src/config.js`.
- **Strict input:** unknown args are rejected (not ignored), there is no type coercion, `new_datetime` needs seconds and an offset. `null` means "not given". Strings are trimmed, so blanks fail.
- **HTTP status** follows the code (400/403/404/422) but the body is the contract. Unexpected errors return 500 with `invalid_request` (the contract has no internal code) and no stack trace.
- **Not done, on purpose:** no database, no auth (identity arrives authenticated), no rate limiting, no idempotency keys. FAQ search is a small keyword scorer; `minisearch` is the upgrade if the FAQ set grows.
