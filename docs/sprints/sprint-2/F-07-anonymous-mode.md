# F-07 Feature Contract: Privacy-by-Design Anonymous Survey Mode

**Sprint:** 2 | **File:** `docs/sprints/sprint-2/F-07-anonymous-mode.md` | **Version:** 1.0 | **Date:** 29 November 2026
**Baseline:** `docs/srs.md` v1.1, `docs/system-sds.md` v1.1 | **Status:** Specified
**Lead:** Pair — Muhammad Asad Aziz & Al Xander James Codino Ybanez | **Reviewer:** Pair review (both authors)

### Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 1.0 | 2026-11-29 | Muhammad Asad Aziz & Al Xander James Codino Ybanez | Initial Sprint 2 contract approved as v1.0 (Specified) before implementation |

---

## 1. Identification

| Item | Value |
|---|---|
| Feature | F-07 Privacy-by-Design Anonymous Survey Mode |
| Functional requirements | FR-17 Anonymous Response Mode, FR-04 View Aggregate Summary (anonymous variant), FR-09 View Own Submissions (anonymous variant), FR-01 / FR-03 (mode selection & notice) |
| Business rules | BR-01 One response per respondent per survey (anonymous), BR-10 Anonymous responses carry no identity, BR-11 Small groups not reported (`< ANON_MIN_RESPONSES`, default 5), BR-14 Anonymous results released only after close |
| NFRs | NFR-04 (anonymous UI notices & suppressed summary), NFR-05 (role/ownership isolation preserved), NFR-06 (parallel anonymous duplicate prevention & quota concurrency), NFR-08 (no identity or record IDs leaked in errors/logs) |
| Actors | Survey Owner (creates anonymous surveys, views suppressed/post-close summaries), Respondent (views anonymous notice, submits once, sees participation day only) |
| Depends on | F-02 (`POST /surveys`, `CHG-14` `maxResponses`), F-03 (`ResponseService.submitResponse`, `my-responses`), F-04 (`SummaryService`, `summaryMath.ts`) |
| Used by | F-06 (free-text answers sorted alphabetically without identity in closed anonymous summaries), F-08 (Sprint 3 date-filtered counts-only & anonymous CSV export honoring `BR-10`/`BR-11`/`BR-14`) |
| Not in this feature | Date-range filter counts-only view & CSV export (F-08, Sprint 3); editing/deleting drafts & scheduled close dates (F-05) |

---

## 2. Feature-level design

### 2.1 Architecture & separation model (SRS D-09, SDS Section 4.6)

```mermaid
flowchart LR
  Sub["POST /surveys/:id/responses (ANONYMOUS)"] --> Lock["SELECT Survey ... FOR UPDATE"]
  Lock --> Part["INSERT Participation (surveyId, respondentId, participatedDay)"]
  Lock --> Resp["INSERT Response (mode=ANONYMOUS, respondentId=NULL, submittedAt=NULL, submittedDay)"]
  Resp --> Ans["INSERT Answer / AnswerSelection"]
  Part -. "No FK or reference" .x Resp
```

Anonymity is enforced structurally rather than by UI labelling:
1. **`Participation` vs `Response` separation (`BR-10`):** Inside `ResponseService.submitResponse`'s single PostgreSQL transaction (retaining `SELECT id FROM "Survey" WHERE id = $1::uuid FOR UPDATE` and `CHG-14` `maxResponses` auto-closure), an `ANONYMOUS` submission inserts:
   - `Participation(surveyId, respondentId = caller, participatedDay = calendarDay(now))` — enforces `BR-01` via `@@unique([surveyId, respondentId])` and powers `alreadyResponded` (`FR-08`) and `/my-responses` (`FR-09`).
   - `Response(surveyId, mode = 'ANONYMOUS', respondentId = null, submittedDay = calendarDay(now), submittedAt = null)` — enforces `BR-10` via SQL check constraint `response_identity_by_mode_chk` and composite foreign key `(surveyId, mode)`.
2. **No `responseId` returned on submit:** `POST /api/v1/surveys/{id}/responses` returns `201 Created` with `{ "data": { "surveyId": "<uuid>", "submitted": true } }` (never `responseId` or `submittedAt`).
3. **Logging rule (SDS Section 4.6 item 7):** For `ANONYMOUS` submissions, application logging records only `userId`, route, and HTTP status — never the request body, answer payload, `Participation.id`, or `Response.id`.

### 2.2 Suppression & release rules (`server/src/domain/suppression.ts`)

`server/src/domain/suppression.ts` is a **pure domain module** with zero database, Express, or HTTP imports (consistent with `AGENTS.md` Section 2 and `DD-15`). `SummaryService.getSummary` (and later `F-08` filtered summary and CSV export) delegates anonymous visibility decisions to `applyAnonymousSuppression(...)`:

| Condition (`mode === 'ANONYMOUS'`) | `suppressed` | `suppressionReason` | `questions` returned | `totalResponses` & `maxResponses` | Rule |
|---|---|---|---|---|---|
| `effectiveStatus !== 'CLOSED'` (open survey, regardless of count — even `>= ANON_MIN_RESPONSES`) | `true` | `"SURVEY_OPEN"` | `[]` | Returned (`totalResponses`, `maxResponses`) | BR-14 (evaluated first) |
| `effectiveStatus === 'CLOSED'` AND `totalResponses < minResponses` (`ANON_MIN_RESPONSES`, default `5`) | `true` | `"BELOW_THRESHOLD"` | `[]` | Returned (`totalResponses`, `maxResponses`) | BR-11 |
| `effectiveStatus === 'CLOSED'` AND `totalResponses >= minResponses` | `false` | `null` | Full aggregates (+ alphabetical unlinked free-text answers when `F-06` is present) | Returned (`totalResponses`, `maxResponses`) | FR-04, FR-17 |
| `mode === 'IDENTIFIED'` | `false` | `null` | Full aggregates (published or closed) | Returned (`totalResponses`, `maxResponses`) | FR-04 |

**Interaction with `CHG-14` (`maxResponses`):**
- When an anonymous survey has `maxResponses` set (e.g., `maxResponses = 5`), responses 1–4 keep the survey `PUBLISHED`, so `suppressionReason` is `"SURVEY_OPEN"`.
- The 5th submission atomically transitions `Survey.status` to `'CLOSED'` and sets `closedAt = now`. Because `effectiveStatus === 'CLOSED'` and `totalResponses === 5 >= ANON_MIN_RESPONSES`, `suppressionReason` immediately becomes `null` (`suppressed: false`) and aggregates are released.
- If an owner configures `maxResponses < ANON_MIN_RESPONSES` (e.g., `maxResponses = 3` when `ANON_MIN_RESPONSES = 5`), the 3rd submission atomically closes the survey (`CLOSED`), transitioning `suppressionReason` from `"SURVEY_OPEN"` to `"BELOW_THRESHOLD"` (`BR-11` still withholds per-question results).
- When `F-05` scheduled close (`closeAt`) passes, `effectiveStatus(survey, now)` becomes `'CLOSED'`, so `suppression.ts` evaluates `BR-11` without requiring a manual close.

### 2.3 Respondent history (`FR-09` anonymous variant)

- **`GET /api/v1/my-responses`**: joins `Participation` with `Survey` for `respondentId = caller`. For `ANONYMOUS` surveys, the service does **not** query `Response` (no `Response` row is linked to `respondentId`) and returns `{ surveyId, title, mode: "ANONYMOUS", status, participated: true, participatedDay, answersAvailable: false }` (omitting `responseId` and `submittedAt: null`). For `IDENTIFIED` surveys, existing Sprint 1 fields (`responseId`, `submittedAt`) remain alongside `answersAvailable: true`.
- **`GET /api/v1/surveys/{id}/my-response`**: loads `Participation` for `(surveyId, caller)` and `Survey`. If no `Participation` exists → `404 NOT_FOUND`. If `survey.mode === 'ANONYMOUS'` → `200 OK` with `{ surveyId, title, mode: "ANONYMOUS", participated: true, participatedDay, answersAvailable: false }`. If `IDENTIFIED` → existing full answers response.
- **`GET /api/v1/responses/{responseId}`**: queries `where { id: responseId, respondentId: caller, mode: 'IDENTIFIED' }` (or checks `respondentId !== caller`); because anonymous `Response` rows have `respondentId = null`, any request for an anonymous response id returns `404 NOT_FOUND` identical to a non-existent UUID.

### 2.4 Failure and boundary cases

| Case | Result |
|---|---|
| `POST /api/v1/surveys` with `mode: "ANONYMOUS"` (with or without `maxResponses`) | `201 Created`, `mode: "ANONYMOUS"` |
| `POST /api/v1/surveys/{id}/responses` on `ANONYMOUS` survey | `201 Created` `{ data: { surveyId, submitted: true } }`; DB has `Response.respondentId = null`, `Response.submittedAt = null`, `Response.submittedDay = Bangkok day`, and separate `Participation` |
| Second or concurrent submit by same respondent on `ANONYMOUS` survey | `409 DUPLICATE_RESPONSE` via `Participation` unique key (`1` `Participation`, `1` `Response`) |
| `GET /api/v1/surveys/{id}/summary` on `DRAFT` anonymous survey | `409 SURVEY_NOT_PUBLISHED` |
| `GET /api/v1/surveys/{id}/summary` on open anonymous survey (0, 4, or 5+ responses) | `200 OK`, `suppressed: true`, `suppressionReason: "SURVEY_OPEN"`, `questions: []`, `totalResponses` & `maxResponses` present |
| `GET /api/v1/surveys/{id}/summary` on closed anonymous survey with 0 or 4 responses (`ANON_MIN_RESPONSES = 5`) | `200 OK`, `suppressed: true`, `suppressionReason: "BELOW_THRESHOLD"`, `questions: []` |
| `GET /api/v1/surveys/{id}/summary` on closed anonymous survey with 5 responses (`ANON_MIN_RESPONSES = 5`) | `200 OK`, `suppressed: false`, `suppressionReason: null`, full aggregates (+ alphabetical free-text answers) |
| Custom `ANON_MIN_RESPONSES` config value (e.g., `3` in unit/API test) | Threshold respects configured value |
| Identified survey (`mode: "IDENTIFIED"`) | Never described as anonymous; never suppressed by `BR-11` or `BR-14` |

### 2.5 Permissions

| Operation | Unauthenticated | Respondent | Survey Owner | Administrator |
|---|---|---|---|---|
| Create/publish/close/read `ANONYMOUS` survey | 401 | 403 | Own only; others 404 | 403 |
| View `ANONYMOUS` summary | 401 | 403 | Own only (`BR-11`/`BR-14` enforced); others 404 | 403 |
| Submit to `ANONYMOUS` survey | 401 | Allow (open, eligible, once) | 403 | 403 |
| View own participation (`my-responses`, `my-response`) | 401 | Own participation day only (no answers) | 403 | 403 |
| `GET /responses/{responseId}` for anonymous response | 401 | `404 NOT_FOUND` | 403 | 403 |

---

## 3. UI specification

| Screen | Behavior |
|---|---|
| `/my-surveys/new` (and `/my-surveys/:surveyId/edit` in F-05) | Add response mode selector (`"Identified"` / `"Anonymous"`): `"Identified — respondents are told that their answers are linked to their name."` and `"Anonymous — answers are stored without respondent identity; results unlock only after close and with at least 5 responses."` |
| `/my-surveys/:surveyId` | Displays `"Anonymous"` mode badge alongside status and quota (`responseCount / maxResponses` or `"Unlimited"`). |
| `/available` | Cards show `"Anonymous"` mode badge (distinguished from `"Identified"`), quota badge when `maxResponses !== null`, `"Responded"` badge if `Participation` exists, and `"View participation"` / `"View my submission"` link. |
| `/available/:surveyId` | Shows `"Anonymous"` badge. **Above the submit button**, shows the exact notice: `"Anonymous survey: your answers are stored with no link to your identity. Results are visible to the owner only after the survey closes."` Confirmation on `201`: `"Anonymous response submitted on <Bangkok date>."` with link to `/my-responses/:surveyId` (never a response ID). |
| `/my-responses` | Lists anonymous surveys with `"Anonymous"` badge, effective status (`Published` or `Closed`), Bangkok `participatedDay`, and `"Participated — answers not linked (anonymous)"` (linking to `/my-responses/:surveyId`). |
| `/my-responses/:surveyId` | For `ANONYMOUS` surveys, displays survey title, `"Anonymous"` badge, `"You participated on <YYYY-MM-DD> (Asia/Bangkok). Answers to anonymous surveys are stored without respondent identity and cannot be retrieved."` (no answers section). |
| `/my-surveys/:surveyId/summary` | Shows `"Total responses: N / M"` (or `"Total responses: N"`). When `suppressed === true` and `suppressionReason === "SURVEY_OPEN"`: banner `"Results are hidden while this anonymous survey is open. Close the survey to view results once enough responses are collected."` When `suppressed === true` and `suppressionReason === "BELOW_THRESHOLD"`: banner `"Results are hidden because fewer than 5 responses were collected (small-group privacy protection)."` When released (`suppressed === false`): renders full aggregates; free-text answers (when `F-06` is present) appear in alphabetical order with zero identity metadata. |

---

## 4. API specification

### 4.1 `POST /api/v1/surveys` (create `ANONYMOUS` draft)

Request accepts `"mode": "ANONYMOUS"` (default remains `"IDENTIFIED"` when omitted) alongside optional `"maxResponses"` (`1–1000` or `null`). Returns `201 Created` with `mode: "ANONYMOUS"`.

### 4.2 `POST /api/v1/surveys/{id}/responses` (`ANONYMOUS` survey, Respondent)

Request body is identical to `F-03` (extended in `F-06`).
`201 Created` when `survey.mode === "ANONYMOUS"`:

```json
{
  "data": {
    "surveyId": "s1…",
    "submitted": true
  }
}
```

No `responseId` or `submittedAt` is returned. Errors: `400 VALIDATION_ERROR`, `401`, `403`, `404`, `409 SURVEY_NOT_OPEN`, `409 DUPLICATE_RESPONSE`.

### 4.3 `GET /api/v1/my-responses` (Respondent)

Returns `200 OK` containing both `IDENTIFIED` and `ANONYMOUS` entries:

```json
{
  "data": [
    {
      "surveyId": "s2…",
      "title": "Anonymous Course Feedback",
      "mode": "ANONYMOUS",
      "status": "PUBLISHED",
      "participated": true,
      "participatedDay": "2026-11-29",
      "answersAvailable": false
    }
  ],
  "meta": { "page": 1, "pageSize": 20, "total": 1 }
}
```

### 4.4 `GET /api/v1/surveys/{id}/my-response` (Respondent, own)

For an `ANONYMOUS` survey where the caller participated (`200 OK`):

```json
{
  "data": {
    "surveyId": "s2…",
    "title": "Anonymous Course Feedback",
    "mode": "ANONYMOUS",
    "participated": true,
    "participatedDay": "2026-11-29",
    "answersAvailable": false
  }
}
```

If the caller has not participated, returns `404 NOT_FOUND`. `GET /api/v1/responses/{responseId}` returns `404 NOT_FOUND` for any anonymous response UUID.

### 4.5 `GET /api/v1/surveys/{id}/summary` (`ANONYMOUS` survey, Survey Owner)

Suppressed while open (`BR-14`):

```json
{
  "data": {
    "surveyId": "s2…",
    "title": "Anonymous Course Feedback",
    "status": "PUBLISHED",
    "mode": "ANONYMOUS",
    "totalResponses": 6,
    "maxResponses": null,
    "suppressed": true,
    "suppressionReason": "SURVEY_OPEN",
    "questions": []
  }
}
```

Suppressed after close when `totalResponses < ANON_MIN_RESPONSES` (`BR-11`):

```json
{
  "data": {
    "surveyId": "s2…",
    "title": "Anonymous Course Feedback",
    "status": "CLOSED",
    "mode": "ANONYMOUS",
    "totalResponses": 4,
    "maxResponses": null,
    "suppressed": true,
    "suppressionReason": "BELOW_THRESHOLD",
    "questions": []
  }
}
```

Released after close when `totalResponses >= ANON_MIN_RESPONSES`: `suppressed: false`, `suppressionReason: null`, `questions` populated as in `F-04` / `F-06` (with free-text answers sorted alphabetically and zero respondent identity).

---

## 5. Data specification

**No Prisma migration is required for F-07.** All required models, columns, enums, unique keys, composite foreign keys, indexes, and SQL check constraints already exist in migrations `0001_initial_schema`, `0002_check_constraints`, and `0003_add_survey_max_responses`:

| Item | Existing schema / constraint relied on |
|---|---|
| `ResponseMode` enum | `IDENTIFIED`, `ANONYMOUS` (`0001_initial_schema`) |
| `Survey` | `mode ResponseMode`, `maxResponses Int?`, `@@unique([id, mode])` (`0001`, `0003`) |
| `Response` | `respondentId String? @db.Uuid`, `submittedAt DateTime?`, `submittedDay DateTime @db.Date`, composite FK `(surveyId, mode) -> Survey(id, mode) onUpdate: Restrict onDelete: Restrict` (`0001`) |
| `Participation` | `surveyId`, `respondentId`, `participatedDay DateTime @db.Date`, `@@unique([surveyId, respondentId])` (`0001`) |
| Raw SQL check constraints | `response_identity_by_mode_chk`: `("mode" = 'IDENTIFIED' AND "respondentId" IS NOT NULL AND "submittedAt" IS NOT NULL) OR ("mode" = 'ANONYMOUS' AND "respondentId" IS NULL AND "submittedAt" IS NULL)` (`0002`); `survey_max_responses_chk` (`0003`); `survey_closed_at_chk` (`0002`) |
| Calendar day precision | `calendarDay(now)` (`Asia/Bangkok`, UTC+7) writes `participatedDay` and `submittedDay` with no time component |
| Configuration | `ANON_MIN_RESPONSES` (integer `>= 1`, default `5`, already validated in `server/src/config/env.ts` and `.env.example`) |

---

## 6. Acceptance criteria

### AC-F07-01 — Owner creates an `ANONYMOUS` survey and Respondent sees anonymous notice before submitting (FR-17, FR-01, FR-03)

**Scenario: create anonymous survey and render anonymous notice**
- **Given** owner1 is logged in and resp1 is logged in
- **When** owner1 creates a survey with `mode: "ANONYMOUS"` (and optional `maxResponses`) and publishes it
- **Then** `POST /api/v1/surveys` returns `201` with `mode: "ANONYMOUS"`
- **And** on `/available` and `/available/{id}` resp1 sees the `"Anonymous"` badge
- **And** above the `"Submit"` button on `/available/{id}` the notice `"Anonymous survey: your answers are stored with no link to your identity. Results are visible to the owner only after the survey closes."` is displayed (never the `"Identified survey..."` notice)

### AC-F07-02 — Anonymous submission stores unlinked answers with day precision and no identifying response or log leaks (FR-17, BR-10)

**Scenario: unlinked persistence and safe response/logging**
- **Given** an open `ANONYMOUS` survey S exists and resp1 submits a valid response via `POST /api/v1/surveys/{S}/responses`
- **Then** the HTTP response is `201` with `{ "data": { "surveyId": S, "submitted": true } }` and **no** `responseId` or `submittedAt` key
- **And** inspecting PostgreSQL directly confirms:
  - `Participation` has 1 row `(surveyId: S, respondentId: resp1.id, participatedDay: Bangkok date)`
  - `Response` has 1 row `(surveyId: S, mode: "ANONYMOUS", respondentId: null, submittedAt: null, submittedDay: Bangkok date)`
  - `Answer` / `AnswerSelection` rows link only to that `Response.id` with zero user reference
- **And** an attempt at DB level to insert an `ANONYMOUS` `Response` row with non-null `respondentId` or `submittedAt` fails `response_identity_by_mode_chk`
- **And** server log output for the submit request contains route/status/userId only and zero answer content or created `Response.id` / `Participation.id`

### AC-F07-03 — Respondent can submit at most once to an `ANONYMOUS` survey, even concurrently (BR-01, NFR-06)

**Scenario: sequential and parallel duplicate anonymous submissions**
- **Given** an open `ANONYMOUS` survey S
- **When** resp1 submits twice sequentially
- **Then** the first returns `201` and the second returns `409 DUPLICATE_RESPONSE`
- **When** resp2 sends 20 parallel `POST /api/v1/surveys/{S}/responses` requests via `Promise.all`
- **Then** exactly `1` returns `201` and `19` return `409 DUPLICATE_RESPONSE`, with exact `1` `Participation` and `1` `Response` row for that submission

### AC-F07-04 — Respondent sees only participation day for `ANONYMOUS` surveys (FR-09 anonymous variant, BR-10)

**Scenario: respondent history and direct response lookup**
- **Given** resp1 submitted to `ANONYMOUS` survey S and `IDENTIFIED` survey I
- **When** resp1 calls `GET /api/v1/my-responses` and `GET /api/v1/surveys/{S}/my-response`
- **Then** `GET /my-responses` includes S with `mode: "ANONYMOUS"`, `participated: true`, Bangkok `participatedDay`, `answersAvailable: false` (no `responseId`), while I retains `responseId`, `submittedAt`, and `answersAvailable: true`
- **And** `GET /surveys/{S}/my-response` returns `200` with `{ surveyId: S, title, mode: "ANONYMOUS", participated: true, participatedDay, answersAvailable: false }` and no `answers` array
- **And** `GET /api/v1/responses/{anonResponseId}` returns `404 NOT_FOUND` identical to a random UUID
- **And** in the UI on `/my-responses/{S}`, resp1 sees the participation day notice and no answers

### AC-F07-05 — Anonymous results are released only after the survey closes, including `CHG-14` `maxResponses` auto-closure (FR-04 anonymous variant, FR-17, BR-14, CHG-14)

**Scenario: open vs closed anonymous summary**
- **Given** owner1 owns an `ANONYMOUS` survey S with `5` or more responses (`>= ANON_MIN_RESPONSES`) while still `PUBLISHED`
- **When** owner1 calls `GET /api/v1/surveys/{S}/summary`
- **Then** the response is `200` with `totalResponses >= 5`, `suppressed: true`, `suppressionReason: "SURVEY_OPEN"`, and `questions: []`
- **When** S closes (via manual `POST /close`, `closeAt` expiry, or reaching `maxResponses = 5` in `CHG-14`) and owner1 calls `GET /api/v1/surveys/{S}/summary`
- **Then** the response is `200` with `status: "CLOSED"`, `suppressed: false`, `suppressionReason: null`, full per-question aggregates, any free-text answers in alphabetical order without respondent identity, and `maxResponses` preserved
- **And** in the UI on `/my-surveys/{S}/summary`, the open-survey suppression banner is shown before close and full results are shown after close

### AC-F07-06 — Small groups (`< ANON_MIN_RESPONSES`) are suppressed after close (FR-04 anonymous variant, BR-11, CHG-14)

**Scenario Outline: small-group threshold boundaries**
- **Given** `ANON_MIN_RESPONSES` is `<threshold>` and owner1's `ANONYMOUS` survey S is `CLOSED` (manually or via `maxResponses = <cap>`) with `<count>` stored responses
- **When** owner1 calls `GET /api/v1/surveys/{S}/summary`
- **Then** `suppressed` is `<suppressed>`, `suppressionReason` is `<reason>`, and `questions` is `<questionsState>`

| threshold | cap | count | suppressed | reason | questionsState |
|---|---|---|---|---|---|
| 5 | null | 0 | true | `BELOW_THRESHOLD` | `[]` |
| 5 | null | 4 | true | `BELOW_THRESHOLD` | `[]` |
| 5 | 3 | 3 | true | `BELOW_THRESHOLD` | `[]` |
| 5 | 5 | 5 | false | `null` | populated |
| 3 | null | 3 | false | `null` | populated |

---

## 7. Software Test Specification

| Test ID | AC | Level | Preconditions / input | Action | Expected result | Planned file |
|---|---|---|---|---|---|---|
| `TEST-F07-01` | `AC-F07-01` | Unit + API + E2E | owner1 & resp1 logged in; `createSurveySchema` | Unit: validate `mode: "ANONYMOUS"` (+ `maxResponses`). API: owner1 creates & publishes `ANONYMOUS` survey. E2E: resp1 opens `/available` & `/available/{id}` | Unit & API: `201` with `mode: "ANONYMOUS"`. E2E: `"Anonymous"` badge and exact anonymous notice visible above `"Submit"` button | `tests/unit/surveySchema.test.ts`; `tests/integration/surveys.test.ts`; `tests/e2e/anonymous-survey.spec.ts` |
| `TEST-F07-02` | `AC-F07-02` | **API + DB (TDD)** | Open `ANONYMOUS` survey S; resp1 logged in; log capture spy | Submit valid response; inspect `Participation`, `Response`, `Answer`, `AnswerSelection` in PostgreSQL; attempt raw DB insert violating `response_identity_by_mode_chk`; inspect captured log lines | `201` `{ data: { surveyId, submitted: true } }` (no `responseId`); `Response.respondentId === null`, `Response.submittedAt === null`, `submittedDay` is Bangkok day; `Participation` unlinked; raw DB check constraint rejects non-null `respondentId`; logs omit body & record IDs | `tests/integration/anonymous.test.ts` |
| `TEST-F07-03` | `AC-F07-03` | API + DB | Open `ANONYMOUS` survey S; resp1 & resp2 logged in | Sequential double submit by resp1; 20 parallel submits by resp2 via `Promise.all` | Sequential: `201` then `409 DUPLICATE_RESPONSE`; parallel: `1×201`, `19×409 DUPLICATE_RESPONSE`, `1` `Participation` & `1` `Response` in DB | `tests/integration/anonymous.test.ts`; `tests/integration/nfr-concurrency.test.ts` |
| `TEST-F07-04` | `AC-F07-04` | API + E2E | resp1 answered `ANONYMOUS` survey S and `IDENTIFIED` survey I | API: `GET /my-responses`, `GET /surveys/{S}/my-response`, `GET /responses/{anonResponseId}` & random UUID. E2E: resp1 opens `/my-responses` & `/my-responses/{S}` | API: S shows `participatedDay`, `answersAvailable: false`, no `responseId`/`answers`; `GET /responses/{anonResponseId}` returns `404` equal to random UUID. E2E: participation day notice shown, zero answers | `tests/integration/anonymous.test.ts`; `tests/e2e/anonymous-survey.spec.ts` |
| `TEST-F07-05` | `AC-F07-05` | **Unit (TDD) + API + E2E** | Unit: `applyAnonymousSuppression` for `PUBLISHED`/`CLOSED` at counts `0..6`. API: open & closed/quota-auto-closed (`maxResponses = 5`) `ANONYMOUS` surveys with `>= 5` responses. E2E: owner1 opens summary before & after close | Unit: call `suppression.ts`. API: call `GET /surveys/{id}/summary` open, after manual close, and after quota auto-close. E2E: check summary banner before close and aggregates after close | Unit & API: open returns `suppressed: true, suppressionReason: "SURVEY_OPEN", questions: []`; closed with `>= 5` returns `suppressed: false, suppressionReason: null` with aggregates (+ alphabetical unlinked free-text). E2E: open-banner then released results | `tests/unit/suppression.test.ts`; `tests/integration/anonymous.test.ts`; `tests/e2e/anonymous-survey.spec.ts` |
| `TEST-F07-06` | `AC-F07-06` | **Unit (TDD) + API + E2E** | Unit: `applyAnonymousSuppression` boundary table (`0`, `4`, `5`, threshold `3`). API: closed `ANONYMOUS` surveys with `0`, `4`, `5` responses and `maxResponses = 3` (`< 5`) auto-closed. E2E: owner1 opens closed survey summary with `4` responses | Unit: evaluate table. API: `GET /surveys/{id}/summary`. E2E: inspect `/my-surveys/{id}/summary` | `0`, `4`, and quota-closed `3` (`< 5`) return `suppressed: true, suppressionReason: "BELOW_THRESHOLD", questions: []`; `5` (and `3` when `ANON_MIN_RESPONSES=3`) release results. E2E: small-group suppression message shown | `tests/unit/suppression.test.ts`; `tests/integration/anonymous.test.ts`; `tests/e2e/anonymous-survey.spec.ts` |

Related NFR tests: `TEST-NFR-04` (anonymous screens at 360 / 768 / 1280 px), `TEST-NFR-05` (owner/respondent isolation on anonymous surveys), `TEST-NFR-06` (parallel duplicate submission & quota auto-closure).

---

## 8. Feature Definition of Done

The Product Definition of Done items D-1 to D-10 (`docs/sprints/sprint-1/definition-of-done.md`) apply. In addition, F-07 is done when:

- `TEST-F07-01` to `TEST-F07-06` pass on the PR head commit, with Red-then-Green commits recorded for `TEST-F07-02`, `TEST-F07-05`, and `TEST-F07-06`.
- `server/src/domain/suppression.ts` has zero database, Express, or HTTP imports.
- Direct PostgreSQL inspection in `TEST-F07-02` confirms zero respondent identity on `Response` rows and functioning `response_identity_by_mode_chk`.
- The reviewer has verified in the PR that no owner or admin route queries `Participation` rows and that anonymous submit logs omit request bodies and created record IDs.
