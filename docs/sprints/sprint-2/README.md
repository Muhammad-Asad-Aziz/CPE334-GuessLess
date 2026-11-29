# Sprint 2 Engineering Contracts

**Product:** Survey and Feedback System (Theme 10: Review, Feedback, and Survey System)
**Course:** CPE 334 Introduction to Software Engineering in the Age of AI Agents, Semester 1/2026
**Folder:** `docs/sprints/sprint-2/` | **Version:** 1.0 (approved contracts) | **Date:** 29 November 2026
**Baseline:** `docs/srs.md` v1.1, `docs/system-sds.md` v1.1, `docs/features.md` v1.2, `docs/traceability.md` v1.5, `docs/sprints/plan.md` v1.0

| Role | Name | Student ID |
|---|---|---|
| Author 1 | Muhammad Asad Aziz | 67070503472 |
| Author 2 | Al Xander James Codino Ybanez | 67070503450 |

### Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 1.0 | 2026-11-29 | Muhammad Asad Aziz & Al Xander James Codino Ybanez | Initial approved Sprint 2 contract set (`F-07`, `F-05`, `F-06`) committed on `docs/#50-sprint2-sprint3-contracts` before Sprint 2 implementation |

---

## 1. Contents

| Document | Contents | AC | Tests | Lead / Reviewer |
|---|---|---|---|---|
| [`F-07-anonymous-mode.md`](F-07-anonymous-mode.md) | F-07 Privacy-by-Design Anonymous Survey Mode | `AC-F07-01` – `AC-F07-06` | `TEST-F07-01` – `TEST-F07-06` | Pair (`Muhammad` & `Al Xander`) |
| [`F-05-edit-schedule-eligibility.md`](F-05-edit-schedule-eligibility.md) | F-05 Draft Editing, Deletion, Scheduled Close & Eligibility Control | `AC-F05-01` – `AC-F05-07` | `TEST-F05-01` – `TEST-F05-07` | `Al Xander` / `Muhammad` |
| [`F-06-extended-questions.md`](F-06-extended-questions.md) | F-06 Extended Question Types (Multiple-Choice & Free-Text) | `AC-F06-01` – `AC-F06-05` | `TEST-F06-01` – `TEST-F06-05` | `Muhammad` / `Al Xander` |

**Totals:** 3 feature contracts, **18 acceptance criteria**, **18 feature tests**, **9 TDD-marked tests** (`TEST-F07-02`, `TEST-F07-05`, `TEST-F07-06`, `TEST-F05-02`, `TEST-F05-03`, `TEST-F05-04`, `TEST-F05-06`, `TEST-F06-02`, `TEST-F06-03`).

**Implementation priority (`docs/sprints/plan.md` Section 4.3):**
1. **F-07 (Anonymous Mode)** is implemented first as paired work so the highest-risk privacy invariants (`BR-10`, `BR-11`, `BR-14`) are locked down early alongside `CHG-14` (`maxResponses`).
2. **F-05 (Edit, Delete, Scheduled Close, Eligibility)** and **F-06 (Multiple-Choice & Free-Text)** follow immediately, with `F-06` integrating cleanly into `F-07`'s post-close anonymous summary (alphabetical unlinked free-text answers).

**Database schema status:** **No Prisma migration is required for Sprint 2.** All tables, columns, enums (`ResponseMode.ANONYMOUS`, `Eligibility.SELECTED`, `QuestionType.MULTIPLE_CHOICE`, `QuestionType.FREE_TEXT`), indexes, composite foreign keys (`(surveyId, mode)`), and SQL check constraints (`response_identity_by_mode_chk`, `answer_single_value_chk`, `survey_max_responses_chk`) already exist in migrations `0001_initial_schema`, `0002_check_constraints`, and `0003_add_survey_max_responses`.

Every feature contract uses the same 8-section layout as Sprint 1: 1 Identification, 2 Feature-level design, 3 UI specification, 4 API specification, 5 Data specification, 6 Acceptance criteria, 7 Software Test Specification, 8 Feature Definition of Done.

---

## 2. Contract lifecycle and versioning

1. Each Sprint 2 contract is committed as **v1.0 (Specified)** in a documentation-only PR into `sprint2-staging` **before** any Sprint 2 production code or test code is written (`DoD D-1`).
2. Any later change to behavior, AC, or tests raises the contract version (`v1.1`, `v1.2`, …) and adds a revision-history row with the reason without rewriting history (`docs/sprints/sprint-1/definition-of-done.md` D-2).
3. Requirement-to-AC-to-test execution status is tracked in `docs/traceability.md` (Sections 2–5).

---

## 3. Shared rules and Sprint 2 route additions

All shared Sprint 1 conventions (`docs/sprints/sprint-1/README.md` Section 4) continue to apply without change:
- Base path `/api/v1`, `{ "data": ... }` success wrapper, `{ "meta": { "page", "pageSize", "total" } }` pagination (`pageSize` default 20, max 100), `{ "error": { "code", "message", "details"?, "requestId" } }` error shape, `X-Request-Id` echo, strict Zod validation rejecting unknown/server-owned fields with `400 VALIDATION_ERROR`, UTC ISO-8601 timestamps in API payloads, and `Asia/Bangkok` (UTC+7) calendar days via `domain/calendarDay.ts`.
- Per-route `authenticate` and `requireRole(...)` guards on `surveysRouter` (never router-level `.use(...)` on `/api/v1/surveys`, preserving `F-03` respondent sub-routes).
- Pure domain modules under `server/src/domain/` (`suppression.ts`, `effectiveStatus.ts`, `surveyLifecycle.ts`, `validateAnswers.ts`, `summaryMath.ts`, `calendarDay.ts`) remain free of database, Express, or HTTP imports.

### Sprint 2 protected endpoints (`NFR-03` & `NFR-05` extension)

Sprint 2 adds 4 protected endpoints (`#15`–`#18`) to `server/tests/helpers/routes.ts` (`PROTECTED_ROUTES`), which must be covered by `TEST-NFR-03` (token sweep) and `TEST-NFR-05` (`rbac-matrix.test.ts`):

| # | Endpoint | Feature | Allowed role | 401 (bad/missing token) | 403 (wrong role) | 404 (other user's record / non-UUID) |
|---|---|---|---|---|---|---|
| 15 | `PATCH /api/v1/surveys/:id` | F-05 | `SURVEY_OWNER` | `TEST-NFR-03` | `TEST-F05-07` / `TEST-NFR-05` | `TEST-F05-07` |
| 16 | `DELETE /api/v1/surveys/:id` | F-05 | `SURVEY_OWNER` | `TEST-NFR-03` | `TEST-F05-07` / `TEST-NFR-05` | `TEST-F05-07` |
| 17 | `PUT /api/v1/surveys/:id/eligibility` | F-05 | `SURVEY_OWNER` | `TEST-NFR-03` | `TEST-F05-07` / `TEST-NFR-05` | `TEST-F05-07` |
| 18 | `GET /api/v1/respondents` | F-05 | `SURVEY_OWNER` | `TEST-NFR-03` | `TEST-F05-07` / `TEST-NFR-05` | – (filtered active respondent list) |

---

## 4. Sprint 2 test inventory

| Level | Feature tests |
|---|---|
| Unit | `TEST-F07-01` (schema part), `TEST-F07-05` (unit part), `TEST-F07-06` (unit part), `TEST-F05-01` (schema part), `TEST-F05-02` (unit part), `TEST-F05-04` (unit part), `TEST-F06-01` (schema/publish part), `TEST-F06-02` (unit part), `TEST-F06-03` (unit part), `TEST-F06-05` (unit part) |
| API / API + DB | `TEST-F07-01` – `TEST-F07-06`, `TEST-F05-01` – `TEST-F05-07`, `TEST-F06-01` – `TEST-F06-05` |
| E2E | `TEST-F07-01`, `TEST-F07-04`, `TEST-F07-05`, `TEST-F07-06`, `TEST-F05-01`, `TEST-F05-02`, `TEST-F05-03`, `TEST-F05-05`, `TEST-F05-06`, `TEST-F06-01`, `TEST-F06-04`, `TEST-F06-05` (UI parts) |
| Extended NFRs | `TEST-NFR-03` and `TEST-NFR-05` (extended to routes `#15`–`#18`), `TEST-NFR-04` (Sprint 2 screens at 360 / 768 / 1280 px) |

**TDD tests (`DoD D-4`, Red commit before Green commit):** `TEST-F07-02`, `TEST-F07-05`, `TEST-F07-06`, `TEST-F05-02`, `TEST-F05-03`, `TEST-F05-04`, `TEST-F05-06`, `TEST-F06-02`, `TEST-F06-03` (9 total).
