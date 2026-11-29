# F-05 Feature Contract: Draft Editing, Deletion, Scheduled Close & Eligibility Control

**Sprint:** 2 | **File:** `docs/sprints/sprint-2/F-05-edit-schedule-eligibility.md` | **Version:** 1.0 | **Date:** 29 November 2026
**Baseline:** `docs/srs.md` v1.1, `docs/system-sds.md` v1.1 | **Status:** Specified
**Lead:** Al Xander James Codino Ybanez | **Reviewer:** Muhammad Asad Aziz

### Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 1.0 | 2026-11-29 | Al Xander James Codino Ybanez & Muhammad Asad Aziz | Initial Sprint 2 contract approved as v1.0 (Specified) before implementation |

---

## 1. Identification

| Item | Value |
|---|---|
| Feature | F-05 Draft Editing, Deletion, Scheduled Close & Eligibility Control |
| Functional requirements | FR-12 Edit Draft Survey, FR-13 Delete Draft Survey, FR-14 Scheduled Close Date, FR-15 Manage Survey Eligibility, FR-08 (extended with `closeAt` & eligibility filtering) |
| Business rules | BR-02 Only open surveys accept responses (close date), BR-03 Questions immutable after publication, BR-04 Lifecycle & publish checks (future `closeAt`, no reopen), BR-05 Owner acts only on own surveys, BR-08 Role decides actions, BR-09 Selected-respondent eligibility, BR-12 Published data retained |
| NFRs | NFR-03 (4 new protected routes `#15`–`#18`), NFR-04 (edit/eligibility UI at 360/768/1280 px), NFR-05 (RBAC + ownership isolation) |
| Actors | Survey Owner (edits, deletes drafts, sets `closeAt` & eligibility, lists active respondents); Respondent (sees only eligible open surveys; keeps `/my-responses` after removal or close) |
| Depends on | F-01 (`requireRole`), F-02 (`SurveyService`, `publishChecks`, `effectiveStatus`), F-03 (`ResponseService`, `my-responses`) |
| Used by | F-07 (`suppression.ts` treats surveys past `closeAt` as `CLOSED`), F-08 (Sprint 3 exports & analysis preserve retained data) |
| Not in this feature | Background cron jobs (`DD-07`: scheduled close uses `effectiveStatus` at read/submit time); reopening a closed survey (explicitly prohibited by `D-16`/`BR-04`) |

---

## 2. Feature-level design

### 2.1 Scheduled close & `effectiveStatus` (`FR-14`, `DD-07`, `DD-14`)

```mermaid
stateDiagram-v2
  [*] --> DRAFT: create (closeAt optional, must be > now if set)
  DRAFT --> PUBLISHED: publish (publishChecks includes closeAt > now)
  PUBLISHED --> CLOSED: manual close OR maxResponses reached OR now >= closeAt (effectiveStatus)
  CLOSED --> [*]
```

- **Stored vs effective status (`DD-14`):** Reaching `closeAt` does not run a background job; `effectiveStatus(survey, now)` evaluates scheduled closure on every read and submit:
  - If `survey.status === 'CLOSED'` → `'CLOSED'`.
  - If `survey.status === 'PUBLISHED'` and `survey.closeAt !== null && survey.closeAt.getTime() <= now.getTime()` → `'CLOSED'`.
  - Otherwise → `survey.status` (so a `DRAFT` whose optional `closeAt` has elapsed stays `'DRAFT'` and remains editable/deletable, while `publishChecks(survey, now)` rejects publishing it until `closeAt` is removed or updated to a future timestamp). *(Implementation note: `server/src/domain/effectiveStatus.ts` and its Sprint 1 `DRAFT`-with-past-`closeAt` unit case are updated in F-05 to enforce this rule.)*
- **Future `closeAt` validation:** Whenever `closeAt` is provided as a non-null ISO-8601 timestamp on `POST /surveys`, `PATCH /surveys/:id`, or at `POST /surveys/:id/publish`, it must satisfy `new Date(closeAt).getTime() > now.getTime()`. Otherwise return `400 VALIDATION_ERROR` naming `closeAt`. Setting `closeAt: null` removes the scheduled close date (allowed only while `DRAFT` or effectively open `PUBLISHED`).
- **Frozen after close (`D-16`):** Once `effectiveStatus(survey, now) === 'CLOSED'` (whether manually closed, auto-closed by `maxResponses`, or past `closeAt`), attempting to set, change, or clear `closeAt` via `PATCH /surveys/:id` returns `409 INVALID_STATE_TRANSITION` so a closed survey can never be reopened. Attempting `POST /surveys/:id/close` on an already effectively closed survey also returns `409 INVALID_STATE_TRANSITION`.

### 2.2 Editing & deleting surveys (`FR-12`, `FR-13`, `BR-03`, `BR-12`, `DD-17`)

1. **`PATCH /api/v1/surveys/:id` (`FR-12`):**
   - Load survey with `where { id, ownerId: caller }`. Not found → `404 NOT_FOUND`.
   - Validate body with strict Zod `updateSurveySchema` (unknown or server-owned fields like `ownerId`, `status`, `publishedAt`, `closedAt`, `id` → `400 VALIDATION_ERROR`).
   - **When `survey.status === 'DRAFT'`:**
     - Any omitted top-level field leaves the existing value unchanged; any provided field updates it.
     - Incomplete drafts remain allowed (`title: ""`, `questions: []`, choice question with `< 2` options). Upper limits of SRS Section 6 and `maxResponses` (`1–1000` or `null`) apply. If `closeAt` is provided and non-null, it must be strictly in the future (`> now` → `400 VALIDATION_ERROR` otherwise).
     - When `questions` is provided, replace the survey's entire `Question` / `Option` tree inside **one Prisma transaction** (`deleteMany` questions for `surveyId` — cascading options — then recreate in array order starting at `position = 1`) per `DD-17`, avoiding `(surveyId, position)` unique conflicts.
   - **When `survey.status !== 'DRAFT'` (`PUBLISHED` or `CLOSED`):**
     - First check immutability (`BR-03`): if the request attempts to include or alter `questions`, `mode`, or `maxResponses` → return `409 SURVEY_LOCKED` (survey unchanged). *(If `questions` / `mode` / `maxResponses` are omitted, only editable fields are inspected.)*
     - Next check `closeAt` (`FR-14`): if `closeAt` key is present in the request body and `effectiveStatus(survey, now) === 'CLOSED'` → return `409 INVALID_STATE_TRANSITION`. If effectively `PUBLISHED` (open) and `closeAt` is non-null and `<= now` → return `400 VALIDATION_ERROR` naming `closeAt`.
     - `title` (when provided, trimmed, `1–120` chars, not blank after publish — matching `DEF-GL-01` / `BR-04` invariant) and `description` (`0–1000` chars) are always editable in both `PUBLISHED` and `CLOSED` states.
2. **`DELETE /api/v1/surveys/:id` (`FR-13`, `BR-12`):**
   - Load survey with `where { id, ownerId: caller }`. Not found → `404 NOT_FOUND`.
   - If `survey.status !== 'DRAFT'` (i.e., `PUBLISHED` or `CLOSED`, regardless of `closeAt`) → return `409 SURVEY_LOCKED` (nothing deleted; database `onDelete: Restrict` from `Response`/`Participation` acts as backstop).
   - If `survey.status === 'DRAFT'` → delete survey (cascading `Question`, `Option`, `SurveyEligibility`) and return `204 No Content`.

### 2.3 Eligibility management (`FR-15`, `BR-09`, `BR-12`, `D-18`)

1. **`GET /api/v1/respondents` (`SURVEY_OWNER` only):**
   - Queries `User` where `role = 'RESPONDENT'` and `isActive = true`, ordered by `displayName` ascending, returning `{ id, displayName, email }` only (never `passwordHash`, inactive users, owners, or admins).
2. **`PUT /api/v1/surveys/:id/eligibility` (`SURVEY_OWNER`, own):**
   - Load survey with `where { id, ownerId: caller }`. Not found → `404 NOT_FOUND`.
   - Evaluate `effectiveStatus(survey, now)`: if `'CLOSED'` → return `409 INVALID_STATE_TRANSITION` (`D-18`).
   - Validate strict body `{ eligibility: 'ALL' | 'SELECTED', respondentIds?: string[] }`:
     - If `eligibility === 'ALL'`: `respondentIds` must be omitted or empty (`[]`); non-empty `respondentIds` with `'ALL'` → `400 VALIDATION_ERROR`.
     - If `eligibility === 'SELECTED'`: `respondentIds` must be a non-empty array of unique UUIDs (`>= 1`). Verify every UUID exists in `User` with `role = 'RESPONDENT'` and `isActive = true`. Any missing ID, non-respondent (`SURVEY_OWNER` / `ADMIN`), or disabled user → `400 VALIDATION_ERROR` naming `respondentIds`.
   - In one Prisma transaction: update `Survey.eligibility` and replace `SurveyEligibility` rows for `surveyId` (`deleteMany` + `createMany` when `'SELECTED'`).
   - Existing `Response` and `Participation` rows are never deleted or modified (`BR-12`).
3. **Respondent visibility & submission (`ResponseService`):**
   - `browseAvailable`: filters `status = 'PUBLISHED'`, `(closeAt IS NULL OR closeAt > now)`, AND `(eligibility = 'ALL' OR eligibleUsers.some({ respondentId: caller }))`.
   - `getSurveyForm` & `submitResponse`: after `DRAFT` check, verify `survey.eligibility === 'ALL' || SurveyEligibility exists for (surveyId, caller)` — if not eligible → `404 NOT_FOUND` (`SDS` Section 5.2 visibility policy; never reveals existence of restricted surveys). Then verify `effectiveStatus(survey, now) === 'PUBLISHED'` — if `CLOSED` → `409 SURVEY_NOT_OPEN`.
   - `listMyResponses`, `getMyResponse`, `getResponseById`: do **not** filter by current eligibility, so a respondent removed from `SurveyEligibility` after responding still sees their own submission (`FR-09`, `D-18`, `Q-06`).

### 2.4 Permissions

| Operation | Unauthenticated | Respondent | Survey Owner | Administrator |
|---|---|---|---|---|
| `PATCH /surveys/:id` | 401 | 403 | Own only; others 404 | 403 |
| `DELETE /surveys/:id` | 401 | 403 | Own `DRAFT` only; `PUBLISHED`/`CLOSED` → 409; others 404 | 403 |
| `PUT /surveys/:id/eligibility` | 401 | 403 | Own `DRAFT`/open `PUBLISHED` only; closed → 409; others 404 | 403 |
| `GET /respondents` | 401 | 403 | Allow (active respondents only) | 403 |

---

## 3. UI specification

| Screen | Behavior |
|---|---|
| `/my-surveys/new` | Adds optional `"Scheduled close date and time (optional, Asia/Bangkok)"` input (`datetime-local` converted to UTC ISO-8601). Client validates future timestamp when filled; server `details` errors shown inline. |
| `/my-surveys/:surveyId` | Displays `closeAt` (Bangkok time or `"No scheduled close"`) and `eligibility` (`"All respondents"` or `"Selected respondents (K)"`). **Draft:** replaces sprint-1 placeholder note with `"Edit survey"`, `"Manage eligibility"`, and `"Delete draft"` (with confirmation dialog `"Delete this draft permanently? This cannot be undone."`). **Open Published:** `"Edit details / close date"` link and `"Manage eligibility"` link. **Closed (manual, quota, or past `closeAt`):** `"Edit title & description"` link; `"Manage eligibility"` and `"Close survey"` hidden/disabled. |
| `/my-surveys/:surveyId/edit` | For `DRAFT`: pre-populated builder allowing edits to title, description, mode, `maxResponses`, `closeAt` (with clear button), and adding/removing/reordering/editing questions & options, saved via `PATCH /surveys/:id`. For `PUBLISHED` (open): title, description, and `closeAt` editable; questions & mode shown read-only with `"Questions and response mode are locked after publication."` For `CLOSED`: only title and description editable; `closeAt` shown read-only (`"Closed surveys cannot be reopened."`). |
| `/my-surveys/:surveyId/eligibility` | Radio toggle `"All active respondents"` vs `"Selected respondents"`. Multi-select checklist of active respondents loaded from `GET /respondents` (`displayName` and `email`). Disabled/warning state when survey is `CLOSED`. Save calls `PUT /surveys/:id/eligibility` and redirects/confirms `"Eligibility updated."` |
| `/available` & `/available/:surveyId` | Shows optional `"Closes: <Bangkok date & time>"` badge when `closeAt !== null`. Surveys past `closeAt` or restricted to other respondents are absent from `/available`; direct navigation to expired survey shows `"This survey is closed."`, and unlisted survey shows `"Survey not found."` |

---

## 4. API specification

### 4.1 `POST /api/v1/surveys` (`closeAt` extension)

Accepts optional nullable `"closeAt": "2026-12-05T10:00:00.000Z"` (must be in the future if non-null; `400 VALIDATION_ERROR` otherwise).

### 4.2 `PATCH /api/v1/surveys/{id}` (Survey Owner, own)

Draft full edit request example:

```json
{
  "title": "Updated Lab Feedback",
  "description": "Updated description",
  "mode": "ANONYMOUS",
  "maxResponses": 50,
  "closeAt": "2026-12-10T16:59:59.000Z",
  "questions": [
    { "type": "RATING", "text": "Updated rating question", "required": true }
  ]
}
```

Post-publish edit request example (open survey):

```json
{
  "title": "Corrected Title",
  "description": "Updated instructions",
  "closeAt": "2026-12-12T16:59:59.000Z"
}
```

`200 OK` returns the full `SurveyDetailDto` (same shape as `GET /api/v1/surveys/{id}`). Errors: `400 VALIDATION_ERROR`, `401`, `403`, `404`, `409 SURVEY_LOCKED`, `409 INVALID_STATE_TRANSITION`.

### 4.3 `DELETE /api/v1/surveys/{id}` (Survey Owner, own)

No request body. `204 No Content` on `DRAFT`. Errors: `401`, `403`, `404`, `409 SURVEY_LOCKED` (`PUBLISHED` or `CLOSED`).

### 4.4 `PUT /api/v1/surveys/{id}/eligibility` (Survey Owner, own)

```json
{
  "eligibility": "SELECTED",
  "respondentIds": ["u-resp1-uuid", "u-resp2-uuid"]
}
```

Or `{ "eligibility": "ALL" }`. `200 OK` returns `{ "data": { "surveyId": "s1…", "eligibility": "SELECTED", "respondentIds": ["u-resp1-uuid", "u-resp2-uuid"] } }` (`respondentIds` is `[]` for `ALL`). Errors: `400 VALIDATION_ERROR`, `401`, `403`, `404`, `409 INVALID_STATE_TRANSITION`.

### 4.5 `GET /api/v1/respondents` (Survey Owner)

```json
{
  "data": [
    { "id": "u-resp1…", "displayName": "Respondent One", "email": "resp1@example.edu" }
  ]
}
```

Errors: `401`, `403`. Never includes `passwordHash`, inactive respondents, `SURVEY_OWNER`, or `ADMIN` accounts.

---

## 5. Data specification

**No Prisma migration is required for F-05.** All columns, enums, relations, and foreign keys already exist in migrations `0001_initial_schema`, `0002_check_constraints`, and `0003_add_survey_max_responses`:

| Item | Existing schema / constraint relied on |
|---|---|
| `Eligibility` enum | `ALL`, `SELECTED` (`0001_initial_schema`) |
| `Survey` | `closeAt DateTime?`, `eligibility Eligibility @default(ALL)`, `maxResponses Int?`, `status SurveyStatus`, `closedAt DateTime?` (`0001`, `0003`) |
| `SurveyEligibility` | Composite PK `@@id([surveyId, respondentId])`, `onDelete: Cascade` to `Survey` and `User` (`0001`) |
| `Question` & `Option` | `onDelete: Cascade` from `Survey -> Question -> Option` supports full draft question replacement (`DD-17`) and `DRAFT` deletion (`0001`) |
| `Response` & `Participation` | `onDelete: Restrict` backstops `BR-12` against deleting `PUBLISHED`/`CLOSED` surveys with data (`0001`) |

---

## 6. Acceptance criteria

### AC-F05-01 — Owner edits an entire `DRAFT` survey atomically (FR-12)

**Scenario: full draft edit including incomplete draft & question replacement**
- **Given** owner1 owns `DRAFT` survey D with 2 questions
- **When** owner1 sends `PATCH /api/v1/surveys/{D}` updating `title`, `description`, `mode`, `maxResponses`, `closeAt`, and replacing `questions` with a different ordered set (including an incomplete choice question with `< 2` options or empty `title`)
- **Then** the response is `200` with the updated survey, positions `1..N`, old questions removed from DB, and `status` still `DRAFT`
- **And** unknown/server-owned fields (`ownerId`, `status`, `publishedAt`) return `400 VALIDATION_ERROR` with nothing changed
- **And** in the UI on `/my-surveys/{D}/edit`, owner1 edits title, `closeAt`, and questions and saves successfully

### AC-F05-02 — Post-publish edits allow title/description, allow future `closeAt` while open, and lock questions/mode/quota/closed `closeAt` (FR-12, FR-14, BR-03, BR-04)

**Scenario Outline: post-publish edit rules (`checkSurveyChange` & `PATCH /surveys/{id}`)**
- **Given** owner1 owns survey S in `<status>` (`PUBLISHED` open, or `CLOSED` manually / via quota / via past `closeAt`)
- **When** owner1 sends `PATCH /api/v1/surveys/{S}` changing `<field>`
- **Then** the response is `<httpStatus>` (`<errorCode>`) and locked/closed fields remain unchanged in the DB

| status | field | httpStatus | errorCode |
|---|---|---|---|
| `PUBLISHED` (open) | `title` & `description` | `200` | — |
| `PUBLISHED` (open) | `closeAt` (future timestamp or `null`) | `200` | — |
| `PUBLISHED` (open) | `closeAt` (past timestamp) | `400` | `VALIDATION_ERROR` |
| `PUBLISHED` (open) | `questions`, `mode`, or `maxResponses` | `409` | `SURVEY_LOCKED` |
| `CLOSED` | `title` & `description` | `200` | — |
| `CLOSED` | `closeAt` (future or `null`) | `409` | `INVALID_STATE_TRANSITION` |
| `CLOSED` | `questions`, `mode`, or `maxResponses` | `409` | `SURVEY_LOCKED` |

### AC-F05-03 — Only `DRAFT` surveys can be deleted; published/closed data is retained (FR-13, BR-12)

**Scenario: draft deletion vs published/closed rejection**
- **Given** owner1 owns a `DRAFT` D, an open `PUBLISHED` P with responses, and a `CLOSED` C with responses
- **When** owner1 sends `DELETE /api/v1/surveys/{D}`
- **Then** the response is `204` and D and its questions are deleted from PostgreSQL
- **When** owner1 sends `DELETE /api/v1/surveys/{P}` and `DELETE /api/v1/surveys/{C}`
- **Then** both return `409 SURVEY_LOCKED` and P, C, and all stored responses remain untouched in PostgreSQL
- **And** in the UI on `/my-surveys/{D}`, clicking `"Delete draft"` and confirming deletes D and redirects to `/my-surveys`

### AC-F05-04 — Scheduled close date blocks past dates and closes open surveys automatically at `closeAt` (FR-14, BR-02, BR-04)

**Scenario: past closeAt rejected and effectiveStatus closes at `closeAt`**
- **Given** owner1 tries to create or update a survey with a past `closeAt`, or tries to publish a `DRAFT` whose saved `closeAt` has already passed
- **Then** create/update returns `400 VALIDATION_ERROR` naming `closeAt`, and `POST /publish` returns `400 VALIDATION_ERROR` (`details` includes `closeAt`) while keeping the survey `DRAFT`
- **Given** survey S is `PUBLISHED` with `closeAt` at `T`
- **When** current time is `< T` → `effectiveStatus` is `PUBLISHED`, S is in `/available-surveys`, and submissions succeed (`201`)
- **When** current time is `>= T` → `effectiveStatus` is `CLOSED`, S is excluded from `/available-surveys`, submissions return `409 SURVEY_NOT_OPEN`, `POST /close` returns `409 INVALID_STATE_TRANSITION`, and `PATCH` `closeAt` returns `409 INVALID_STATE_TRANSITION`

### AC-F05-05 — Owner lists active respondents and manages eligibility while draft or open (FR-15)

**Scenario: respondent picker and eligibility validation**
- **Given** active respondents (`resp1`–`resp3`), an inactive respondent, `owner2`, and `admin1` exist
- **When** owner1 calls `GET /api/v1/respondents`
- **Then** `200` returns only active `RESPONDENT` accounts (`id`, `displayName`, `email` — zero `passwordHash`, zero inactive/owner/admin accounts)
- **When** owner1 sets `eligibility: "SELECTED"` with `[resp1.id]` on draft D or open survey P via `PUT /api/v1/surveys/{id}/eligibility`
- **Then** `200` persists `Survey.eligibility = "SELECTED"` and `SurveyEligibility` rows
- **When** owner1 sends `SELECTED` with `[]`, an owner/admin ID, or a disabled respondent ID → `400 VALIDATION_ERROR`
- **When** owner1 sends `PUT /eligibility` on a `CLOSED` (manual, quota, or past `closeAt`) survey → `409 INVALID_STATE_TRANSITION`

### AC-F05-06 — Selected eligibility restricts discovery/submission while preserving existing responses (FR-15, FR-08, BR-09, BR-12)

**Scenario: unlisted respondent blocked; removed respondent keeps history**
- **Given** open survey S has `eligibility: "SELECTED"` for `[resp1.id]` only
- **When** resp2 calls `GET /api/v1/available-surveys`, `GET /api/v1/available-surveys/{S}`, and `POST /api/v1/surveys/{S}/responses`
- **Then** S is absent from `/available-surveys`, and `GET /available-surveys/{S}` & `POST /responses` return `404 NOT_FOUND`
- **Given** resp1 submits a valid response to S (`201`), and owner1 later updates eligibility to `[resp2.id]`
- **Then** S's `responseCount` and summary still include resp1's response (`BR-12`), resp1 still sees S and their submission in `/my-responses` and `/surveys/{S}/my-response` (`FR-09`), and resp2 can now see and submit to S

### AC-F05-07 — Owner and role guards enforced on all F-05 routes (BR-05, BR-08, NFR-05)

**Scenario: cross-owner and wrong-role access**
- **Given** owner1 owns S, and owner2, resp1, admin1, and unauthenticated callers exist
- **When** owner2 calls `PATCH /surveys/{S}`, `DELETE /surveys/{S}`, or `PUT /surveys/{S}/eligibility`
- **Then** each returns `404 NOT_FOUND` equal to a random UUID (except `requestId`) with S unchanged
- **When** resp1 or admin1 calls any of the 4 F-05 routes → `403 FORBIDDEN`; unauthenticated → `401 UNAUTHENTICATED`

---

## 7. Software Test Specification

| Test ID | AC | Level | Preconditions / input | Action | Expected result | Planned file |
|---|---|---|---|---|---|---|
| `TEST-F05-01` | `AC-F05-01` | Unit + API + DB + E2E | Draft D with 2 questions; owner1 logged in | Unit: `updateSurveySchema` valid/invalid cases. API/DB: `PATCH /surveys/{D}` replacing questions & updating metadata, plus strict unknown-field payload. E2E: edit via `/my-surveys/{D}/edit` | `200` with full replacement persisted in DB, old questions gone; unknown field → `400`. E2E: updated fields & questions visible | `tests/unit/surveySchema.test.ts`; `tests/integration/surveys.edit.test.ts`; `tests/e2e/owner-edit-eligibility.spec.ts` |
| `TEST-F05-02` | `AC-F05-02` | **Unit (TDD) + API + DB + E2E** | Unit: `checkSurveyChange`. API/DB: open `PUBLISHED` survey P and `CLOSED` survey C (manual/quota/expired); owner1 logged in. E2E: `/my-surveys/{P}/edit` | Evaluate every row of AC-F05-02 table via unit, `PATCH /surveys/{id}`, and UI edit screen | `title`/`description` → `200`; open future/`null` `closeAt` → `200`; past `closeAt` → `400`; `questions`/`mode`/`maxResponses` → `409 SURVEY_LOCKED`; closed `closeAt` → `409 INVALID_STATE_TRANSITION`; DB unchanged on errors | `tests/unit/surveyLifecycle.test.ts`; `tests/integration/surveys.edit.test.ts`; `tests/e2e/owner-edit-eligibility.spec.ts` |
| `TEST-F05-03` | `AC-F05-03` | **API + DB (TDD) + E2E** | Draft D, `PUBLISHED` P with response, `CLOSED` C with response; owner1 logged in | API/DB: `DELETE /surveys/{D}`, `DELETE /surveys/{P}`, `DELETE /surveys/{C}`. E2E: delete draft button & confirm on `/my-surveys/{D}` | D deleted (`204`, 0 DB rows); P & C return `409 SURVEY_LOCKED` with surveys & responses intact. E2E: D removed from `/my-surveys` | `tests/integration/surveys.edit.test.ts`; `tests/e2e/owner-edit-eligibility.spec.ts` |
| `TEST-F05-04` | `AC-F05-04` | **Unit (TDD) + API + DB** | Unit: `effectiveStatus(survey, now)` & `publishChecks(survey, now)`. API/DB: survey with past `closeAt` & published survey expiring at `T` | Unit: test `< T`, `=== T`, `> T`, and `DRAFT` with past `closeAt`. API/DB: create/edit/publish past `closeAt`; read `/available-surveys`, submit, close, and `PATCH` `closeAt` after `T` | Unit: `DRAFT` stays `DRAFT`, `PUBLISHED` becomes `CLOSED` at `<= now`; `publishChecks` flags past `closeAt`. API: past `closeAt` → `400`; expired `PUBLISHED` hidden from `/available-surveys`, submit `409 SURVEY_NOT_OPEN`, close & `PATCH closeAt` `409 INVALID_STATE_TRANSITION` | `tests/unit/effectiveStatus.test.ts`; `tests/unit/surveyLifecycle.test.ts`; `tests/integration/surveys.schedule.test.ts` |
| `TEST-F05-05` | `AC-F05-05` | API + E2E | Active `resp1`–`resp3`, inactive respondent, `owner2`, `admin1`; draft D, open P, closed C | API: `GET /respondents`; `PUT /surveys/{id}/eligibility` with `SELECTED`, `ALL`, `[]`, owner ID, disabled ID, and on C. E2E: `/my-surveys/{P}/eligibility` | `GET /respondents` returns active respondents only (no `passwordHash`); valid `SELECTED`/`ALL` → `200`; invalid list → `400`; closed survey → `409 INVALID_STATE_TRANSITION`. E2E: picker saves selection | `tests/integration/surveys.eligibility.test.ts`; `tests/e2e/owner-edit-eligibility.spec.ts` |
| `TEST-F05-06` | `AC-F05-06` | **API + DB (TDD) + E2E** | Open survey S eligible for `[resp1]` only; `resp1`, `resp2` | API/DB & E2E: resp2 checks `/available-surveys`, `/available-surveys/{S}`, and `POST /responses`; resp1 submits, owner1 changes eligibility to `[resp2]`, resp1 checks `/my-responses` & `/my-response`, owner1 checks summary, resp2 submits | resp2 initially hidden (`404` on direct access); after change resp1 response remains in summary & `/my-responses`, and resp2 sees & submits (`201`) | `tests/integration/surveys.eligibility.test.ts`; `tests/e2e/owner-edit-eligibility.spec.ts` |
| `TEST-F05-07` | `AC-F05-07` | API | owner1 owns S; owner2, resp1, admin1 | Call all 4 new F-05 routes across non-owner, wrong-role, and unauthenticated callers + route parity check | owner2 → `404` equal to random UUID; resp1/admin1 → `403`; unauthenticated → `401` | `tests/integration/surveys.ownership.test.ts`; `tests/integration/rbac-matrix.test.ts`; `tests/integration/nfr-token-auth.test.ts` |

Related NFR tests: `TEST-NFR-03` (token sweep `#15`–`#18`), `TEST-NFR-04` (edit & eligibility screens at 360 / 768 / 1280 px), `TEST-NFR-05` (RBAC matrix `#15`–`#18`).

---

## 8. Feature Definition of Done

The Product Definition of Done items D-1 to D-10 (`docs/sprints/sprint-1/definition-of-done.md`) apply. In addition, F-05 is done when:

- `TEST-F05-01` to `TEST-F05-07` pass on the PR head commit, with Red-then-Green commits recorded for `TEST-F05-02`, `TEST-F05-03`, `TEST-F05-04`, and `TEST-F05-06`.
- `PROTECTED_ROUTES` (`tests/helpers/routes.ts`) includes routes `#15`–`#18` and passes `TEST-NFR-03` and `TEST-NFR-05`.
- The reviewer has verified in the PR that draft question replacement runs in one transaction (`DD-17`), closed surveys cannot have `closeAt` or eligibility modified, and `GET /respondents` exposes no `passwordHash` or non-active/non-respondent accounts.
