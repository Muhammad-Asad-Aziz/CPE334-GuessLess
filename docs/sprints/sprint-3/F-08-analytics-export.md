# F-08 Feature Contract: Individual Response Inspection, Date-Filtered Analysis & CSV Export

**Sprint:** 3 *(Final Delivery by 13 Dec 2026)* | **File:** `docs/sprints/sprint-3/F-08-analytics-export.md` | **Version:** 1.0 | **Date:** 29 November 2026
**Baseline:** `docs/srs.md` v1.1, `docs/system-sds.md` v1.1 | **Status:** Specified
**Lead:** Muhammad Asad Aziz | **Reviewer:** Al Xander James Codino Ybanez

### Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 1.0 | 2026-11-29 | Muhammad Asad Aziz & Al Xander James Codino Ybanez | Initial Sprint 3 contract approved as v1.0 (Specified) before implementation |

---

## 1. Identification

| Item | Value |
|---|---|
| Feature | F-08 Individual Response Inspection, Date-Filtered Analysis & CSV Export |
| Functional requirements | FR-18 View Individual Responses, FR-19 Filtered Analysis, FR-20 Export Results |
| Business rules | BR-05 Owner acts only on own surveys, BR-08 Role decides actions, BR-10 Anonymous responses carry no identity, BR-11 Small-group suppression (`< ANON_MIN_RESPONSES`), BR-14 Anonymous results only after close & anonymous date filters show counts only |
| NFRs | NFR-03 (token sweep `#21`–`#23`), NFR-04 (individual responses & filtered summary UI at 360/768/1280 px), NFR-05 (`SURVEY_OWNER`-own isolation), NFR-08 (safe CSV/error handling) |
| Actors | Survey Owner (`SURVEY_OWNER`); Respondent and Administrator (denied `403`) |
| Depends on | F-04 (`SummaryService`, `summaryMath.ts`), F-06 (`MULTIPLE_CHOICE` & `FREE_TEXT` formatting/export), F-07 (`suppression.ts`, `ANONYMOUS` rules), `domain/calendarDay.ts` |
| Not in this feature | Cross-tabulations, significance tests, or non-CSV exports (`docs/srs.md` Section 1.5) |

---

## 2. Feature-level design

### 2.1 Individual response inspection (`FR-18`, `BR-05`, `BR-10`)

- **`GET /api/v1/surveys/:id/responses` (`SURVEY_OWNER`, own):**
  - Load survey with `where { id, ownerId: caller }`. Not found → `404 NOT_FOUND`.
  - If `survey.status === 'DRAFT'` → `409 SURVEY_NOT_PUBLISHED`.
  - If `survey.mode === 'ANONYMOUS'` → **`404 NOT_FOUND`** (`FR-18`, `BR-10`: individual response inspection does not exist for anonymous surveys).
  - Paginated (`page`, `pageSize` default 20, max 100), ordered `submittedAt DESC`, returning `{ responseId, respondentDisplayName, submittedAt }` (zero `passwordHash` or `email` unless needed; contract uses `respondentDisplayName` per `FR-18`).
- **`GET /api/v1/surveys/:id/responses/:responseId` (`SURVEY_OWNER`, own):**
  - Load survey with `where { id, ownerId: caller }` (`404` if missing; `409 SURVEY_NOT_PUBLISHED` if `DRAFT`; `404` if `ANONYMOUS`).
  - Load `Response` where `{ id: responseId, surveyId: id }` with `respondent { displayName }` and ordered question answers (`selectedOptions`, `rating`, `textValue`). Not found or non-UUID `responseId` → `404 NOT_FOUND`.

### 2.2 Date-filtered summary analysis (`FR-19`, `D-14`, `BR-11`, `BR-14`)

- **Query parameters on `GET /api/v1/surveys/:id/summary`:**
  - Optional `from` and `to` strings in `YYYY-MM-DD` format (valid calendar dates in `Asia/Bangkok` UTC+7).
  - Validation: invalid date string (e.g., `"2026-02-30"` or `"not-a-date"`) or `from > to` → `400 VALIDATION_ERROR` naming `from`/`to`. Either `from`, `to`, or both may be supplied (`from` only = `>= from`; `to` only = `<= to`).
  - Conversion: `Response.submittedDay` stores the `Asia/Bangkok` calendar day (`@db.Date`), so SQL filters directly on `submittedDay >= fromDate AND submittedDay <= toDate` (inclusive) and computes `dailyCounts: Array<{ day: string; count: number }>` via `Response.groupBy(['submittedDay'])` ordered chronologically (`day` ascending `YYYY-MM-DD`).
- **Response behavior by mode:**
  - **`IDENTIFIED` survey (published or closed):** returns filtered `totalResponses`, `dailyCounts`, and per-question aggregates computed over responses within `[from, to]`.
  - **`ANONYMOUS` survey (`BR-11`, `BR-14`):**
    - Delegates to `domain/suppression.ts` using total survey response count vs `ANON_MIN_RESPONSES` and `effectiveStatus(survey, now)`:
      - While open (`effectiveStatus !== 'CLOSED'`) → `suppressed: true, suppressionReason: "SURVEY_OPEN", dailyCounts: [], questions: []`.
      - Closed with total survey responses `< ANON_MIN_RESPONSES` → `suppressed: true, suppressionReason: "BELOW_THRESHOLD", dailyCounts: [], questions: []`.
      - Closed with total survey responses `>= ANON_MIN_RESPONSES`:
        - **When `from` or `to` is present (date-filtered view, `BR-14`):** returns filtered `totalResponses` and `dailyCounts` **ONLY**, with **`questions: []`** (`suppressed: false, suppressionReason: null, countsOnly: true`) so owners cannot isolate an individual's answers by subtracting overlapping date ranges (`D-17`).
        - **When neither `from` nor `to` is present (unfiltered):** returns full `questions` (as in `F-07`) plus optional `dailyCounts`.

### 2.3 CSV export (`FR-20`, `BR-10`, `BR-11`, `BR-14`)

- **`GET /api/v1/surveys/:id/export?format=csv&scope=summary|responses&from=&to=` (`SURVEY_OWNER`, own):**
  - Validate query with strict Zod: `format` required `"csv"` (unsupported format → `400 VALIDATION_ERROR`), `scope` optional `"summary" | "responses"` (default `"summary"`), optional valid `from`/`to` (`from <= to`).
  - Load survey (`where { id, ownerId: caller }`, `404` if missing; `409 SURVEY_NOT_PUBLISHED` if `DRAFT`).
  - **`scope=responses`:**
    - If `survey.mode === 'ANONYMOUS'` → **`404 NOT_FOUND`** (`BR-10`, `FR-20`: individual exports are for `IDENTIFIED` surveys only).
    - If `IDENTIFIED`: returns `200 OK` (`Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="survey-<id>-responses.csv"`). Columns: `responseId`, `respondentDisplayName`, `submittedAt` (Bangkok ISO/display), plus one column per ordered question (`Q1: <text>`, ...; multiple selections joined with `"; "`).
  - **`scope=summary`:**
    - Returns `200 OK` (`Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="survey-<id>-summary.csv"`).
    - Honors `BR-10`, `BR-11`, and `BR-14` via `suppression.ts`:
      - If `ANONYMOUS` and `SUPPRESSED` (`SURVEY_OPEN` or `BELOW_THRESHOLD`): CSV includes header metadata (`surveyId`, `title`, `mode`, `status`, `totalResponses`, `suppressed`, `suppressionReason`) with **zero** per-question rows, zero per-day rows, and zero free-text answers.
      - If `ANONYMOUS` and date-filtered (`from`/`to` on closed survey `>= ANON_MIN_RESPONSES`): CSV contains `totalResponses` and `dailyCounts` rows only (`BR-14`, no per-question rows).
      - Otherwise (unfiltered closed `ANONYMOUS >= threshold`, or `IDENTIFIED`): CSV contains summary rows (`questionPosition`, `questionType`, `questionText`, `answered`, `optionOrMetric`, `countOrValue`, `percent`, and unlinked `freeTextAnswers` sorted alphabetically in `ANONYMOUS` mode).
  - **CSV safety:** Quote fields containing commas, quotes, or newlines per RFC 4180, and prefix cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'` to prevent spreadsheet formula injection.

### 2.4 Permissions

| Operation | Unauthenticated | Respondent | Survey Owner | Administrator |
|---|---|---|---|---|
| `GET /surveys/:id/responses`, `.../responses/:responseId` | 401 | 403 | Own `IDENTIFIED` published/closed (`DRAFT` → `409`; `ANONYMOUS` / other owner → `404`) | 403 |
| `GET /surveys/:id/summary?from=&to=` | 401 | 403 | Own published/closed (`DRAFT` → `409`; others → `404`) | 403 |
| `GET /surveys/:id/export?format=csv` | 401 | 403 | Own published/closed (`DRAFT` → `409`; `ANONYMOUS` + `scope=responses` / others → `404`) | 403 |

---

## 3. UI specification

| Screen | Behavior |
|---|---|
| `/my-surveys/:surveyId/summary` | Adds inclusive date-range inputs (`"From date"`, `"To date"`, `"Apply filter"`, `"Clear"`), `"Daily responses"` table/bars (`YYYY-MM-DD` → count), `"Export Summary CSV"` button, and (for `IDENTIFIED` surveys only) `"View individual responses"` link + `"Export Individual Responses CSV"` button. For `ANONYMOUS` surveys when a date filter is applied after close (`>= 5` responses), renders `"Filtered view for anonymous surveys shows response counts per day only (per-question results are hidden to protect respondent privacy)."` |
| `/my-surveys/:surveyId/responses` | Lists individual `IDENTIFIED` responses (`respondentDisplayName`, `submittedAt` in Bangkok time, `"View answers"` link; stacked cards at `360 px`). Empty state `"No responses yet."` For `ANONYMOUS` surveys (`404`), displays `"Individual responses are not available for anonymous surveys."` |
| `/my-surveys/:surveyId/responses/:responseId` | Displays respondent `displayName`, submission timestamp (Bangkok time), and each question's answer (single/multiple-choice options, rating 1–5, or free-text). |

---

## 4. API specification

### 4.1 `GET /api/v1/surveys/{id}/responses?page=1&pageSize=20` (`IDENTIFIED`, Survey Owner)

```json
{
  "data": [
    {
      "responseId": "r1…",
      "respondentDisplayName": "Respondent One",
      "submittedAt": "2026-11-29T05:12:00.000Z"
    }
  ],
  "meta": { "page": 1, "pageSize": 20, "total": 1 }
}
```

### 4.2 `GET /api/v1/surveys/{id}/responses/{responseId}` (`IDENTIFIED`, Survey Owner)

```json
{
  "data": {
    "responseId": "r1…",
    "surveyId": "s1…",
    "respondentDisplayName": "Respondent One",
    "submittedAt": "2026-11-29T05:12:00.000Z",
    "answers": [
      { "questionId": "q1…", "position": 1, "text": "…", "type": "SINGLE_CHOICE", "selectedOptions": [{ "id": "o1…", "text": "Yes" }], "rating": null, "textValue": null }
    ]
  }
}
```

### 4.3 `GET /api/v1/surveys/{id}/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` (Survey Owner)

For a closed `ANONYMOUS` survey (`totalResponses >= 5`) with `from`/`to` supplied (`200 OK`):

```json
{
  "data": {
    "surveyId": "s2…",
    "title": "Anonymous Course Feedback",
    "status": "CLOSED",
    "mode": "ANONYMOUS",
    "totalResponses": 3,
    "maxResponses": null,
    "suppressed": false,
    "suppressionReason": null,
    "countsOnly": true,
    "dailyCounts": [
      { "day": "2026-11-28", "count": 1 },
      { "day": "2026-11-29", "count": 2 }
    ],
    "questions": []
  }
}
```

### 4.4 `GET /api/v1/surveys/{id}/export?format=csv&scope=summary|responses&from=&to=` (Survey Owner)

Returns `200 OK`, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="…"`.

---

## 5. Data specification

**No Prisma migration is required for F-08.** `Response.submittedDay` (`@db.Date`, Asia/Bangkok calendar day), `@@index([surveyId, submittedDay])`, `Response.submittedAt`, `Response.respondentId`, `Answer`, and `AnswerSelection` already exist in migration `0001_initial_schema`.

---

## 6. Acceptance criteria

### AC-F08-01 — Owner inspects individual responses for `IDENTIFIED` surveys only (FR-18, BR-05, BR-10)

**Scenario: list and open individual responses**
- **Given** owner1 owns published/closed `IDENTIFIED` survey I with responses from `resp1` and `resp2`, `DRAFT` D, and `ANONYMOUS` survey A
- **When** owner1 calls `GET /api/v1/surveys/{I}/responses` and `GET /api/v1/surveys/{I}/responses/{r1}`
- **Then** both return `200` with `respondentDisplayName`, `submittedAt`, and answers
- **When** owner1 calls either endpoint on A → returns `404 NOT_FOUND`
- **When** owner1 calls either endpoint on D → returns `409 SURVEY_NOT_PUBLISHED`

### AC-F08-02 — Date-range filter uses inclusive `Asia/Bangkok` days and returns daily counts (FR-19, D-14)

**Scenario: UTC+7 calendar day boundary filtering**
- **Given** `IDENTIFIED` survey I has a response at `2026-11-28T17:30:00.000Z` (`2026-11-29 00:30` Bangkok) and one at `2026-11-28T16:30:00.000Z` (`2026-11-28 23:30` Bangkok)
- **When** owner1 calls `GET /api/v1/surveys/{I}/summary?from=2026-11-29&to=2026-11-29`
- **Then** `200 OK` returns `totalResponses: 1`, `dailyCounts: [{ day: "2026-11-29", count: 1 }]`, and per-question aggregates computed only from that response
- **And** `from=2026-11-30&to=2026-11-28` or malformed dates return `400 VALIDATION_ERROR`

### AC-F08-03 — Anonymous date filters show counts only and honor `BR-11`/`BR-14` (FR-19, BR-11, BR-14)

**Scenario: anonymous filtered summary**
- **Given** `ANONYMOUS` survey A has 6 responses across `2026-11-28` and `2026-11-29`
- **When** A is open and owner1 queries `?from=2026-11-28&to=2026-11-29` → `suppressed: true`, `suppressionReason: "SURVEY_OPEN"`, `dailyCounts: []`, `questions: []`
- **When** A is closed and owner1 queries `?from=2026-11-28&to=2026-11-29` → `suppressed: false`, `countsOnly: true`, `dailyCounts` populated, and **`questions: []`** (zero per-question or free-text results)
- **When** A is closed with `4` responses (`< 5`) and filtered → `suppressed: true`, `suppressionReason: "BELOW_THRESHOLD"`, `dailyCounts: []`, `questions: []`

### AC-F08-04 — CSV export honors mode, `BR-10`, `BR-11`, and `BR-14` (FR-20)

**Scenario: summary and individual CSV exports**
- **Given** `IDENTIFIED` survey I and `ANONYMOUS` survey A (open, closed `< 5`, and closed `>= 5`)
- **When** owner1 calls `GET /api/v1/surveys/{I}/export?format=csv&scope=responses` → `200` `text/csv` with `respondentDisplayName`, timestamps, and all question columns
- **When** owner1 calls `GET /api/v1/surveys/{A}/export?format=csv&scope=responses` → `404 NOT_FOUND`
- **When** owner1 calls `GET /api/v1/surveys/{A}/export?format=csv&scope=summary` while open or `< 5` → `200` CSV with header totals and suppression reason only (no question rows, no identity); after close with `>= 5` → summary rows with zero respondent identity and alphabetical free-text answers

### AC-F08-05 — Role and ownership isolation across all F-08 endpoints (BR-05, BR-07, BR-08, NFR-05)

**Scenario: unauthorized access**
- **Given** owner1 owns I, and owner2, resp1, admin1 exist
- **When** owner2 calls any F-08 route on I → `404 NOT_FOUND`
- **When** resp1 or admin1 calls any F-08 route → `403 FORBIDDEN`; unauthenticated → `401 UNAUTHENTICATED`

---

## 7. Software Test Specification

| Test ID | AC | Level | Preconditions / input | Action | Expected result | Planned file |
|---|---|---|---|---|---|---|
| `TEST-F08-01` | `AC-F08-01` | API + E2E | `IDENTIFIED` I (with responses), `DRAFT` D, `ANONYMOUS` A; owner1 | API: list & open individual responses on I, D, A. E2E: open `/my-surveys/{I}/responses` & detail | I → `200` with display name, timestamp, answers; A → `404`; D → `409`. E2E renders list & detail | `tests/integration/analytics.test.ts`; `tests/e2e/analytics-export.spec.ts` |
| `TEST-F08-02` | `AC-F08-02` | Unit + API + E2E | `IDENTIFIED` I with responses spanning Bangkok midnight (`16:30Z` vs `17:30Z`) | Unit: Bangkok day range conversion. API: `GET /summary?from=&to=` valid & invalid ranges. E2E: filter UI | Inclusive Bangkok day filter returns `count: 1` & filtered aggregates; invalid/inverted range → `400` | `tests/unit/calendarDay.test.ts`; `tests/integration/analytics.test.ts`; `tests/e2e/analytics-export.spec.ts` |
| `TEST-F08-03` | `AC-F08-03` | **Unit (TDD) + API** | `suppression.ts` & `ANONYMOUS` survey A (open `>= 5`, closed `< 5`, closed `>= 5`) | Unit & API: query filtered summary in each state | Open / `< 5` → suppressed (`dailyCounts: []`, `questions: []`); closed `>= 5` filtered → `countsOnly: true`, `dailyCounts` present, `questions: []` | `tests/unit/suppression.test.ts`; `tests/integration/analytics.test.ts` |
| `TEST-F08-04` | `AC-F08-04` | API + E2E | `IDENTIFIED` I (incl. formula-prefix text `"=SUM(1,2)"`), `ANONYMOUS` A (open, closed `< 5`, closed `>= 5`) | Call `/export?format=csv` across scopes & states; E2E click export buttons | Valid UTF-8 CSV with formula-safe escaping; A `scope=responses` → `404`; A summary CSV obeys `BR-10`/`BR-11`/`BR-14` | `tests/integration/export.test.ts`; `tests/e2e/analytics-export.spec.ts` |
| `TEST-F08-05` | `AC-F08-05` | API | owner1 owns I; owner2, resp1, admin1; `PROTECTED_ROUTES` `#21`–`#23` | Call all F-08 routes across wrong owner, wrong role, unauthenticated + route parity | owner2 → `404`; resp1/admin1 → `403`; unauthenticated → `401`; route parity passes | `tests/integration/rbac-matrix.test.ts`; `tests/integration/nfr-token-auth.test.ts` |

Related NFR tests: `TEST-NFR-03` (`#21`–`#23`), `TEST-NFR-04` (responses & filter UI at 360 / 768 / 1280 px), `TEST-NFR-05` (`#21`–`#23`).

---

## 8. Feature Definition of Done

The Product Definition of Done items D-1 to D-10 (`docs/sprints/sprint-1/definition-of-done.md`) apply. In addition, F-08 is done when:

- `TEST-F08-01` to `TEST-F08-05` pass on the PR head commit, with Red-then-Green commits recorded for `TEST-F08-03`.
- `PROTECTED_ROUTES` (`tests/helpers/routes.ts`) includes routes `#21`–`#23` and passes `TEST-NFR-03` and `TEST-NFR-05`.
- The reviewer has verified in the PR that anonymous date-filtered summaries and CSV exports route through `domain/suppression.ts` and never disclose individual responses or per-question results before close / below threshold / in filtered anonymous views.
