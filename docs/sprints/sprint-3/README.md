# Sprint 3 Engineering Contracts

**Product:** Survey and Feedback System (Theme 10: Review, Feedback, and Survey System)
**Course:** CPE 334 Introduction to Software Engineering in the Age of AI Agents, Semester 1/2026
**Folder:** `docs/sprints/sprint-3/` | **Version:** 1.0 (approved contracts) | **Date:** 29 November 2026
**Baseline:** `docs/srs.md` v1.1, `docs/system-sds.md` v1.1, `docs/features.md` v1.2, `docs/traceability.md` v1.5, `docs/sprints/plan.md` v1.0

| Role | Name | Student ID |
|---|---|---|
| Author 1 | Muhammad Asad Aziz | 67070503472 |
| Author 2 | Al Xander James Codino Ybanez | 67070503450 |

### Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 1.0 | 2026-11-29 | Muhammad Asad Aziz & Al Xander James Codino Ybanez | Initial approved Sprint 3 contract set (`F-09`, `F-08`, `SR-06`) committed on `docs/#50-sprint2-sprint3-contracts` before implementation |

---

## 1. Contents & Delivery Schedule

| Document | Contents | AC | Tests | Target Milestone | Lead / Reviewer |
|---|---|---|---|---|---|
| [`F-09-admin-users.md`](F-09-admin-users.md) | F-09 System Administrator Account Governance | `AC-F09-01` – `AC-F09-04` | `TEST-F09-01` – `TEST-F09-04` | **Deliverable 2 Part C (by 29 Nov 2026)** | `Al Xander` / `Muhammad` |
| [`F-08-analytics-export.md`](F-08-analytics-export.md) | F-08 Individual Response Inspection, Date-Filtered Analysis & CSV Export | `AC-F08-01` – `AC-F08-05` | `TEST-F08-01` – `TEST-F08-05` | Final Delivery (by 13 Dec 2026) | `Muhammad` / `Al Xander` |
| [`SR-06-login-throttling.md`](SR-06-login-throttling.md) | SR-06 Login Throttling (`NFR-11`) & Final Accessibility / Cloud Verification Plan (`NFR-12`, `NFR-01`, `NFR-04`, `NFR-07`) | `AC-SR06-01` | `TEST-NFR-11`, `TEST-NFR-12` (ref) | Final Delivery (by 13 Dec 2026) | `Al Xander` / `Muhammad` |

**Totals:** 2 feature contracts + 1 system responsibility contract, **10 acceptance criteria**, **10 STS tests** (`TEST-F09-01` – `TEST-F09-04`, `TEST-F08-01` – `TEST-F08-05`, `TEST-NFR-11`) plus final `TEST-NFR-12` (`NFR-12` accessibility) verification, **2 TDD-marked tests** (`TEST-F09-02`, `TEST-F08-03`).

**Database schema status:** **No Prisma migration is required for Sprint 3.** `User.isActive` (`0001_initial_schema`), `Response.submittedDay` and `@@index([surveyId, submittedDay])` (`0001_initial_schema`), and `LOGIN_RATE_*` config variables (`server/src/config/env.ts`, `.env.example`) already exist.

---

## 2. Deliverable 2 Part C vs Final Delivery Split

Per Deliverable 2 and `docs/sprints/plan.md` Section 5:
- **Implemented & tested for Deliverable 2 (29 Nov 2026):** **F-09** (`F-09-admin-users.md`), which depends only on F-01's existing `authenticate` active-user check and proves genuine tested Sprint 3 progress on `main` without blocking on Sprint 2.
- **Specified now, implemented for Final Delivery (29 Nov – 13 Dec 2026):** **F-08** (depends on `F-04`, `F-06`, `F-07`) and **SR-06** (`NFR-11`), followed by final `TEST-NFR-12` (axe-core + keyboard E2E) and GCP re-verification of `TEST-NFR-01`, `TEST-NFR-04`, and `TEST-NFR-07`.

---

## 3. Shared rules and Sprint 3 route additions

All shared Sprint 1 & Sprint 2 conventions (`docs/sprints/sprint-1/README.md` Section 4 and `docs/sprints/sprint-2/README.md` Section 3) apply.

### Sprint 3 protected endpoints (`NFR-03` & `NFR-05` extension)

Sprint 3 adds 5 new protected Express routes (`#19`–`#23`) to `server/tests/helpers/routes.ts` (`PROTECTED_ROUTES`), and extends route `#8` (`GET /api/v1/surveys/:id/summary`) with optional `from` and `to` query parameters:

| # | Endpoint | Feature | Allowed role | 401 (bad/missing token) | 403 (wrong role) | 404 (other user's record / non-UUID / anonymous) |
|---|---|---|---|---|---|---|
| 19 | `GET /api/v1/users` | F-09 | `ADMIN` | `TEST-NFR-03` | `TEST-F09-04` / `TEST-NFR-05` | – (admin account list) |
| 20 | `PATCH /api/v1/users/:userId` | F-09 | `ADMIN` | `TEST-NFR-03` | `TEST-F09-04` / `TEST-NFR-05` | `TEST-F09-03` |
| 21 | `GET /api/v1/surveys/:id/responses` | F-08 | `SURVEY_OWNER` | `TEST-NFR-03` | `TEST-F08-05` / `TEST-NFR-05` | `TEST-F08-01` / `TEST-F08-05` |
| 22 | `GET /api/v1/surveys/:id/responses/:responseId` | F-08 | `SURVEY_OWNER` | `TEST-NFR-03` | `TEST-F08-05` / `TEST-NFR-05` | `TEST-F08-01` / `TEST-F08-05` |
| 23 | `GET /api/v1/surveys/:id/export` | F-08 | `SURVEY_OWNER` | `TEST-NFR-03` | `TEST-F08-05` / `TEST-NFR-05` | `TEST-F08-04` / `TEST-F08-05` |

---

## 4. Final `NFR-12` & Cloud NFR Verification Plan (Sprint 3 Final Delivery)

| Verification | Target | Planned check |
|---|---|---|
| `TEST-NFR-12` (`NFR-12`, `SR-03`) | 0 "serious" or "critical" violations; full keyboard-only login & submit | Playwright + `@axe-core/playwright` scan across main screens (`/login`, `/available`, `/available/:id`, `/my-responses`, `/my-surveys`, `/my-surveys/new`, `/my-surveys/:id/summary`, `/admin/users`) plus keyboard-only (`Tab`/`Space`/`Enter`) login and survey submission journey in `tests/e2e/a11y.spec.ts` |
| `TEST-NFR-01` (GCP) | p95 `< 300 ms` | Re-measure against Cloud Run + Cloud SQL or production-parity dataset before `v1.0.0` |
| `TEST-NFR-04` (final) | 0 horizontal overflow at 360 / 768 / 1280 px | Re-run responsive E2E across all Sprint 1–3 screens |
| `TEST-NFR-07` (GCP) | 100% data durability across Cloud Run revision redeploy/restart | Verify persisted surveys/responses survive Cloud Run container replacement before `v1.0.0` |

**TDD tests (`DoD D-4`, Red commit before Green commit):** `TEST-F09-02` (`BR-13`) and `TEST-F08-03` (`BR-11`/`BR-14` anonymous date-filter counts-only rule).
