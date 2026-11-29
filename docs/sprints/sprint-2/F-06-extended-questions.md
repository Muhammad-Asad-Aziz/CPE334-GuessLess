# F-06 Feature Contract: Extended Question Types (Multiple-Choice & Free-Text)

**Sprint:** 2 | **File:** `docs/sprints/sprint-2/F-06-extended-questions.md` | **Version:** 1.0 | **Date:** 29 November 2026
**Baseline:** `docs/srs.md` v1.1, `docs/system-sds.md` v1.1 | **Status:** Specified
**Lead:** Muhammad Asad Aziz | **Reviewer:** Al Xander James Codino Ybanez

### Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 1.0 | 2026-11-29 | Muhammad Asad Aziz & Al Xander James Codino Ybanez | Initial Sprint 2 contract approved as v1.0 (Specified) before implementation |

---

## 1. Identification

| Item | Value |
|---|---|
| Feature | F-06 Extended Question Types (Multiple-Choice & Free-Text) |
| Functional requirements | FR-16 Additional Question Types (`MULTIPLE_CHOICE` and `FREE_TEXT`), FR-01 / FR-03 / FR-04 / FR-09 (extended to new types) |
| Business rules | BR-04 Publish checks (`MULTIPLE_CHOICE` needs 2–10 options), BR-06 Response completely valid (`MULTIPLE_CHOICE` & `FREE_TEXT`), BR-10 (alphabetical unlinked free-text in `ANONYMOUS` summaries) |
| NFRs | NFR-04 (builder, take-survey, submission detail, and summary screens at 360/768/1280 px), NFR-08 (safe validation errors) |
| Actors | Survey Owner (creates/edits `MULTIPLE_CHOICE` and `FREE_TEXT` questions, reads summary), Respondent (submits & views own answers in identified surveys) |
| Depends on | F-02 (`surveySchema.ts`, `publishChecks`), F-03 (`validateAnswers.ts`, `ResponseService`), F-04 (`SummaryService`, `summaryMath.ts`) |
| Used by | F-07 (alphabetical unlinked free-text in closed anonymous summaries), F-08 (Sprint 3 individual view & CSV exports include multi-choice & free-text) |
| Not in this feature | File uploads, branching/skip logic, text mining (`docs/srs.md` Section 1.5) |

---

## 2. Feature-level design

### 2.1 Survey schema & publish checks (`FR-16`, `BR-04`)

- **`createSurveySchema` & `updateSurveySchema` (`server/src/schemas/surveySchema.ts`):**
  - `questions[i].type` accepts `"SINGLE_CHOICE" | "RATING" | "MULTIPLE_CHOICE" | "FREE_TEXT"`.
  - `SINGLE_CHOICE` and `MULTIPLE_CHOICE`: `options` is an optional array of `0–10` items on draft save (`options[j].text` trimmed, `1–100` chars).
  - `RATING` and `FREE_TEXT`: `options` must be omitted or empty `[]`; providing non-empty `options` on `FREE_TEXT` or `RATING` returns `400 VALIDATION_ERROR` naming `questions[i].options`.
- **`publishChecks` (`server/src/domain/surveyLifecycle.ts`):**
  - Both `SINGLE_CHOICE` and `MULTIPLE_CHOICE` require at least `2` options (`2–10`) to publish (`{ field: "questions[i].options", issue: "a choice question needs at least 2 options to publish" }`).
  - `FREE_TEXT` and `RATING` require no options to publish.

### 2.2 Answer validation (`validateAnswers.ts`, `BR-06`)

`submitResponseSchema` adds optional `text: z.string().optional()` on each answer item alongside `optionIds` and `rating` (preserving `.strict()`, so unknown fields still return `400 VALIDATION_ERROR`).

`validateAnswers(survey, answers)` validates every item and collects all errors together:

| Question type | Valid answer shape | Invalid cases (`400 VALIDATION_ERROR`) |
|---|---|---|
| `SINGLE_CHOICE` | `optionIds` of length 1 belonging to that question; no `rating`, no `text` | Length `!= 1`, unknown option ID, or `rating`/`text` present → `answers[i].optionIds` |
| `RATING` | Integer `1–5`; no `optionIds`, no `text` | Non-integer, `< 1`, `> 5`, or `optionIds`/`text` present → `answers[i].rating` |
| `MULTIPLE_CHOICE` | `optionIds` array of `1` or more **distinct** option IDs belonging to that question; no `rating`, no `text` (if question is optional, omit answer item from `answers` rather than sending `[]`) | Empty `[]`, duplicate option IDs in `optionIds`, option ID not belonging to that question, or `rating`/`text` present → `answers[i].optionIds` |
| `FREE_TEXT` | `text` string of `0–1,000` UTF-8 characters (`.length <= 1000`); no `optionIds`, no `rating`. If `question.required === true`, `text.trim().length >= 1` (at least 1 non-whitespace char). If `question.required === false`, empty/whitespace `text` (up to 1,000 chars) or omitting the question is accepted | Missing `text` or non-string; `text.length > 1000` (even when optional); whitespace-only `""` / `"   "` when `required === true`; or `optionIds`/`rating` present → `answers[i].text` |

All existing `BR-06` rules remain active: missing required question (`field: "answers"`), unknown `questionId` (`answers[i].questionId`), and duplicate `questionId` (`answers[i].questionId`).

### 2.3 Persistence & respondent view (`ResponseService.ts`)

- **`MULTIPLE_CHOICE`:** inserts 1 `Answer` row (`ratingValue: null`, `textValue: null`) and `K >= 1` `AnswerSelection` rows (`@@id([answerId, optionId])`).
- **`FREE_TEXT`:** when `text.trim().length > 0`, inserts 1 `Answer` row (`textValue: ans.text`, `ratingValue: null`, no `AnswerSelection` rows). When an optional `FREE_TEXT` item is omitted or submitted blank/whitespace-only (`text.trim().length === 0`), no `Answer` row is inserted so `answered` in summaries accurately counts substantive text responses.
- **`formatSubmissionDetail` (`GET /surveys/:id/my-response`, `GET /responses/:id` for `IDENTIFIED` surveys):** every formatted answer object includes `selectedOptions` (`[]` for non-choice), `rating` (`null` for non-rating), and `text` (`string | null`, non-null for answered `FREE_TEXT`).

### 2.4 Summary aggregation (`SummaryService.ts` & `domain/summaryMath.ts`, `FR-04`, `FR-16`)

1. **`MULTIPLE_CHOICE`:**
   - SQL aggregates reuse `Answer.groupBy(['questionId'])` (`answered` = distinct respondents who answered the question) and `AnswerSelection.groupBy(['optionId'])` (per-option `count`).
   - `buildSummary` computes `percent = answered === 0 ? null : roundHalfUpScaled(count * 100, answered, 10)` (1 decimal place, integer half-up). Because respondents may select multiple options, option percentages are each out of `answered` and **may sum to more than 100%** (e.g., 2 respondents each selecting both Option A and Option B → `count: 2, percent: 100.0` for both). When `answered === 0`, `percent` is `null` (consistent with `F-04` and `summaryMath.ts`).
2. **`FREE_TEXT`:**
   - SQL queries `Answer` where `questionId IN (...)` and `textValue IS NOT NULL`, selecting **only** `{ questionId, textValue }` (never `responseId`, `respondentId`, or `submittedAt`).
   - `answered` = number of non-null `textValue` answers for that question; `answers` = array of `string` values.
   - Ordering: for `ANONYMOUS` surveys (`BR-10`, SDS Section 4.6), `answers` are sorted **alphabetically** (`localeCompare` ascending, deterministic order) with zero submission-order leakage; for `IDENTIFIED` summaries, answers are ordered deterministically (e.g., by `Answer.id` or `submittedAt` without exposing identity in the summary endpoint).
   - Suppression (`F-07`): when `suppression.ts` returns `suppressed: true`, `questions` is `[]`, so zero free-text strings or option counts are exposed.

### 2.5 Failure and boundary cases

| Case | Result |
|---|---|
| `MULTIPLE_CHOICE` draft with 0 or 1 option | Saved as draft (`201`/`200`); `POST /publish` returns `400 VALIDATION_ERROR` naming `questions[i].options` |
| `FREE_TEXT` question with non-empty `options` | `400 VALIDATION_ERROR` naming `questions[i].options` |
| `MULTIPLE_CHOICE` answer with duplicate option IDs `[o1, o1]` or `[]` | `400 VALIDATION_ERROR` naming `answers[i].optionIds`, transaction rolled back |
| `MULTIPLE_CHOICE` answer with option ID from another question | `400 VALIDATION_ERROR` naming `answers[i].optionIds`, transaction rolled back |
| `FREE_TEXT` answer of 1,000 UTF-8 chars (e.g., Thai/English text) | Accepted (`201`) and persisted verbatim |
| `FREE_TEXT` answer of 1,001 chars (required or optional) | `400 VALIDATION_ERROR` naming `answers[i].text`, transaction rolled back |
| Required `FREE_TEXT` answer `"   "` (spaces/tabs/newlines only) | `400 VALIDATION_ERROR` naming `answers[i].text`, transaction rolled back |
| Optional `FREE_TEXT` omitted or `"   "` | Accepted (`201`); omitted from summary `answered` count & `answers` list |
| `MULTIPLE_CHOICE` percentages summing > 100% | `200`, each option `count / answered * 100` to 1 decimal place |

---

## 3. UI specification

| Screen | Behavior |
|---|---|
| `/my-surveys/new` & `/my-surveys/:surveyId/edit` | Question type selector adds `"Multiple choice (select many)"` (`MULTIPLE_CHOICE`) and `"Free text"` (`FREE_TEXT`). `MULTIPLE_CHOICE` shows the same add/remove/reorder options editor (`0–10` options, `2–10` to publish) as single choice. `FREE_TEXT` hides the options editor and notes `"Respondents can enter up to 1,000 characters."` |
| `/my-surveys/:surveyId` | Displays `"Multiple choice"` / `"Free text"` type labels and options (when choice). |
| `/available/:surveyId` | `MULTIPLE_CHOICE`: renders a checkbox group (`fieldset` + `legend` + labelled checkboxes). `FREE_TEXT`: renders a labelled `<textarea>` with live character count `"N / 1,000 characters"` and required/whitespace validation feedback. |
| `/my-responses/:surveyId` | Displays all chosen checkbox labels for `MULTIPLE_CHOICE` and the submitted text (or `"No answer"` if optional and skipped) for `FREE_TEXT`. |
| `/my-surveys/:surveyId/summary` | `MULTIPLE_CHOICE`: horizontal bars per option showing `"<text> — <count> (<percent>%)"` (note `"Multiple selections allowed; percentages may exceed 100%."`); `"—"` when `percent` is `null`. `FREE_TEXT`: `"N answers"` and a clean scrollable/stacked list of answer text cards (no respondent names; `"No answers yet."` when `answered === 0`). All elements stack cleanly at 360 / 768 / 1280 px (`NFR-04`). |

---

## 4. API specification

### 4.1 `POST /api/v1/surveys` & `PATCH /api/v1/surveys/{id}` (extended question types)

```json
{
  "title": "Course Extended Feedback",
  "mode": "IDENTIFIED",
  "questions": [
    {
      "type": "MULTIPLE_CHOICE",
      "text": "Which labs helped most?",
      "required": true,
      "options": [{ "text": "Lab 5" }, { "text": "Lab 6" }, { "text": "Lab 7" }]
    },
    {
      "type": "FREE_TEXT",
      "text": "Any additional comments?",
      "required": false
    }
  ]
}
```

### 4.2 `POST /api/v1/surveys/{id}/responses` (extended answers)

```json
{
  "answers": [
    { "questionId": "q1…", "optionIds": ["o1…", "o3…"] },
    { "questionId": "q2…", "text": "Lab 5 deployment was very clear." }
  ]
}
```

### 4.3 `GET /api/v1/surveys/{id}/my-response` & `GET /api/v1/responses/{responseId}` (`IDENTIFIED`)

Each item in `data.answers` includes `"text"`:

```json
{
  "questionId": "q2…",
  "position": 2,
  "text": "Any additional comments?",
  "type": "FREE_TEXT",
  "selectedOptions": [],
  "rating": null,
  "textValue": "Lab 5 deployment was very clear."
}
```

*(Note: to keep JSON key names unambiguous alongside question `text`, the answer item in `my-response` uses `textValue: string | null`, while `Question.text` remains `text`.)*

### 4.4 `GET /api/v1/surveys/{id}/summary` (extended question results)

```json
{
  "questionId": "q1…",
  "position": 1,
  "text": "Which labs helped most?",
  "type": "MULTIPLE_CHOICE",
  "answered": 2,
  "options": [
    { "optionId": "o1…", "text": "Lab 5", "count": 2, "percent": 100.0 },
    { "optionId": "o2…", "text": "Lab 6", "count": 1, "percent": 50.0 },
    { "optionId": "o3…", "text": "Lab 7", "count": 1, "percent": 50.0 }
  ]
}
```

```json
{
  "questionId": "q2…",
  "position": 2,
  "text": "Any additional comments?",
  "type": "FREE_TEXT",
  "answered": 2,
  "answers": [
    "Great team workflow!",
    "Lab 5 deployment was very clear."
  ]
}
```

---

## 5. Data specification

**No Prisma migration is required for F-06.** All enums, columns, tables, indexes, and SQL check constraints already exist in migrations `0001_initial_schema` and `0002_check_constraints`:

| Item | Existing schema / constraint relied on |
|---|---|
| `QuestionType` enum | `SINGLE_CHOICE`, `RATING`, `MULTIPLE_CHOICE`, `FREE_TEXT` (`0001_initial_schema`) |
| `Answer` | `ratingValue Int?`, `textValue String? @db.VarChar(1000)`, `@@unique([responseId, questionId])`, `@@index([questionId])` (`0001`) |
| `AnswerSelection` | `@@id([answerId, optionId])`, `@@index([optionId])` (`0001`) |
| Raw SQL check constraints | `answer_single_value_chk`: `CHECK (num_nonnulls("ratingValue", "textValue") <= 1)` (`0002_check_constraints`) |

---

## 6. Acceptance criteria

### AC-F06-01 — Owner creates, edits, and publishes `MULTIPLE_CHOICE` and `FREE_TEXT` questions (FR-16, BR-04)

**Scenario: draft and publish validation for extended question types**
- **Given** owner1 is logged in
- **When** owner1 creates a `DRAFT` with a `MULTIPLE_CHOICE` question (`1` option) and a `FREE_TEXT` question (no options)
- **Then** `POST /api/v1/surveys` returns `201`, and `POST /api/v1/surveys/{id}/publish` returns `400 VALIDATION_ERROR` naming `questions[0].options`
- **When** owner1 attempts to create/edit a `FREE_TEXT` question with `options: [{ text: "Bad" }]`
- **Then** the request returns `400 VALIDATION_ERROR` naming `questions[i].options`
- **When** owner1 updates the `MULTIPLE_CHOICE` question to `2`–`10` options and publishes
- **Then** `POST /publish` returns `200` with `status: "PUBLISHED"`

### AC-F06-02 — Multiple-choice answer validation rejects invalid, duplicate, or foreign selections (FR-16, BR-06)

**Scenario Outline: multiple-choice answer validation**
- **Given** an open survey with a required `MULTIPLE_CHOICE` question Q1 (options O1, O2) and another question Q2 (option O_OTHER)
- **When** a submission sends `<payload>` for Q1
- **Then** the validation/API result is `<result>` and invalid requests store 0 rows

| payload | result |
|---|---|
| `optionIds: ["O1"]` | accepted (`201`) |
| `optionIds: ["O1", "O2"]` | accepted (`201`) |
| `optionIds: []` | rejected `400`, field `answers[0].optionIds` |
| `optionIds: ["O1", "O1"]` (duplicate) | rejected `400`, field `answers[0].optionIds` |
| `optionIds: ["O_OTHER"]` (wrong question) | rejected `400`, field `answers[0].optionIds` |
| `optionIds: ["O1"], rating: 4` | rejected `400`, field `answers[0].optionIds` |
| `optionIds: ["O1"], text: "hi"` | rejected `400`, field `answers[0].optionIds` |
| omitted when Q1 is `required: true` | rejected `400`, field `answers` |
| omitted when Q1 is `required: false` | accepted (`201`) |

### AC-F06-03 — Free-text answer validation enforces length and non-whitespace rules (FR-16, BR-06)

**Scenario Outline: free-text answer validation**
- **Given** an open survey with a `FREE_TEXT` question Q1 (`required` = `<required>`)
- **When** a submission sends `<payload>` for Q1
- **Then** the validation/API result is `<result>` and invalid requests store 0 rows

| required | payload | result |
|---|---|---|
| true | `text: "A"` | accepted (`201`) |
| true | `text` of 1,000 UTF-8 chars (incl. Thai) | accepted (`201`) |
| true | `text: ""` or `"   \n\t "` | rejected `400`, field `answers[0].text` |
| true | `text` of 1,001 chars | rejected `400`, field `answers[0].text` |
| false | `text` of 1,001 chars | rejected `400`, field `answers[0].text` |
| false | omitted or `"   "` | accepted (`201`) |
| true | `text: "ok", optionIds: ["O1"]` or `rating: 3` | rejected `400`, field `answers[0].text` |

### AC-F06-04 — Multiple-choice selections and free-text answers persist and display to the respondent (FR-16, FR-03, FR-09)

**Scenario: persistence and respondent submission view**
- **Given** resp1 submits 2 selected options for `MULTIPLE_CHOICE` Q1 and `"Clear slides"` for `FREE_TEXT` Q2 on an `IDENTIFIED` survey
- **Then** PostgreSQL holds 2 `AnswerSelection` rows for Q1's `Answer` and `textValue = "Clear slides"` for Q2's `Answer`
- **And** `GET /api/v1/surveys/{id}/my-response` returns both `selectedOptions` on Q1 and `textValue: "Clear slides"` on Q2
- **And** in the UI on `/available/{id}` and `/my-responses/{id}`, checkboxes, textarea (`N / 1,000`), and submitted answers render accurately

### AC-F06-05 — Summary aggregates multiple-choice counts/percentages (>100% allowed) and unlinked free-text lists (FR-16, FR-04, BR-10)

**Scenario: summary calculation and display**
- **Given** 2 respondents answer `MULTIPLE_CHOICE` Q1 (`resp1`: `[O1, O2]`; `resp2`: `[O1]`) and `FREE_TEXT` Q2 (`resp1`: `"Zebra"`; `resp2`: `"Apple"`), and a 3rd respondent leaves optional Q2 blank
- **When** owner1 requests `GET /api/v1/surveys/{id}/summary`
- **Then** Q1 reports `answered: 2`, `O1: { count: 2, percent: 100.0 }`, `O2: { count: 1, percent: 50.0 }` (sum 150.0%)
- **And** an unanswered `MULTIPLE_CHOICE` question (`answered: 0`) reports `percent: null` for all options
- **And** Q2 reports `answered: 2` and `answers` containing `["Apple", "Zebra"]` with zero respondent identity
- **And** when the survey is `ANONYMOUS` and closed with `>= ANON_MIN_RESPONSES`, Q2's `answers` are strictly sorted alphabetically (`["Apple", "Zebra"]`)

---

## 7. Software Test Specification

| Test ID | AC | Level | Preconditions / input | Action | Expected result | Planned file |
|---|---|---|---|---|---|---|
| `TEST-F06-01` | `AC-F06-01` | Unit + API + E2E | `surveySchema`, `publishChecks`; owner1 logged in | Unit: `MULTIPLE_CHOICE` (`0`, `1`, `2`, `10`, `11` options) & `FREE_TEXT` (with/without options). API & E2E: create, fail publish at 1 option, add 2nd option, publish | Unit & API: `FREE_TEXT` with options → `400`; `MULTIPLE_CHOICE` draft `1` option saved, publish → `400`, `2` options → `200`. E2E: builder & detail render types cleanly | `tests/unit/surveySchema.test.ts`; `tests/unit/surveyLifecycle.test.ts`; `tests/integration/surveys.test.ts`; `tests/e2e/extended-questions.spec.ts` |
| `TEST-F06-02` | `AC-F06-02` | **Unit (TDD) + API + DB** | `validateAnswers` & published `MULTIPLE_CHOICE` survey | Unit & API: evaluate every row of AC-F06-02 table and check DB row counts after failures | Unit: exact error fields. API/DB: `400 VALIDATION_ERROR` and `0` rows stored on invalid cases; `201` on valid single/multi selections | `tests/unit/validateAnswers.test.ts`; `tests/integration/responses.extended.test.ts` |
| `TEST-F06-03` | `AC-F06-03` | **Unit (TDD) + API + DB** | `validateAnswers` & published `FREE_TEXT` survey (required & optional) | Unit & API: evaluate every row of AC-F06-03 table (0, 1,000, 1,001 UTF-8 chars, whitespace-only) and check DB row counts | Unit: exact error fields. API/DB: `400 VALIDATION_ERROR` and `0` rows stored on invalid cases; `201` on `1,000` UTF-8 chars & optional blank | `tests/unit/validateAnswers.test.ts`; `tests/integration/responses.extended.test.ts` |
| `TEST-F06-04` | `AC-F06-04` | API + DB + E2E | Published `IDENTIFIED` survey with `MULTIPLE_CHOICE` & `FREE_TEXT`; resp1 | API/DB: submit multi-choice + free-text, inspect `Answer`/`AnswerSelection` rows, call `GET /my-response`. E2E: submit via checkboxes & textarea and open `/my-responses/{id}` | API/DB: `2` `AnswerSelection` rows + `Answer.textValue` stored; `my-response` matches. E2E: character counter, checkboxes, and detail view render | `tests/integration/responses.extended.test.ts`; `tests/e2e/extended-questions.spec.ts` |
| `TEST-F06-05` | `AC-F06-05` | Unit + API + E2E | Unit: `buildSummary` with `MULTIPLE_CHOICE` (incl. `answered: 0` & `>100%`) & `FREE_TEXT`. API & E2E: `IDENTIFIED` and closed `ANONYMOUS` (`>= 5`) surveys with multi-choice + free-text | Unit: call `buildSummary`. API: `GET /surveys/{id}/summary`. E2E: open `/my-surveys/{id}/summary` | Multi-choice `count` & 1-dp `percent` (`null` when `0`, sum `> 100%` allowed); free-text `answered` excludes blank optional answers; `ANONYMOUS` list sorted alphabetically with zero identity | `tests/unit/summaryMath.test.ts`; `tests/integration/summary.test.ts`; `tests/e2e/extended-questions.spec.ts` |

Related NFR tests: `TEST-NFR-04` (extended builder, checkboxes/textarea, and summary cards at 360 / 768 / 1280 px), `TEST-NFR-08` (validation error shapes).

---

## 8. Feature Definition of Done

The Product Definition of Done items D-1 to D-10 (`docs/sprints/sprint-1/definition-of-done.md`) apply. In addition, F-06 is done when:

- `TEST-F06-01` to `TEST-F06-05` pass on the PR head commit, with Red-then-Green commits recorded for `TEST-F06-02` and `TEST-F06-03`.
- Pure domain functions `validateAnswers.ts`, `surveyLifecycle.ts`, and `summaryMath.ts` retain zero DB/Express/HTTP imports.
- The reviewer has verified in the PR that `SummaryService` uses SQL counts/`groupBy` for `MULTIPLE_CHOICE` and selects only `{ questionId, textValue }` for `FREE_TEXT` (never loading respondent IDs), and that `ANONYMOUS` free-text arrays are alphabetically sorted.
