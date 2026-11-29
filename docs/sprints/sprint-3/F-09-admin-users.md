# F-09 Feature Contract: System Administrator Account Governance

**Sprint:** 3 *(Deliverable 2 Part C implementation target)* | **File:** `docs/sprints/sprint-3/F-09-admin-users.md` | **Version:** 1.0 | **Date:** 29 November 2026
**Baseline:** `docs/srs.md` v1.1, `docs/system-sds.md` v1.1 | **Status:** Specified
**Lead:** Al Xander James Codino Ybanez | **Reviewer:** Muhammad Asad Aziz

### Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 1.0 | 2026-11-29 | Al Xander James Codino Ybanez & Muhammad Asad Aziz | Initial Sprint 3 contract approved as v1.0 (Specified) before implementation |

---

## 1. Identification

| Item | Value |
|---|---|
| Feature | F-09 System Administrator Account Governance |
| Functional requirements | FR-21 Manage User Accounts |
| Business rules | BR-08 Each account has one role; Admin has no access to surveys or responses; server-owned fields rejected, BR-13 Disabled accounts have no access (login blocked AND existing JWTs rejected immediately) |
| NFRs | NFR-03 (token sweep `#19`–`#20`), NFR-04 (`/admin/users` at 360/768/1280 px), NFR-05 (`ADMIN`-only guards + `ADMIN` denied `403` on survey/response routes), NFR-08 (`passwordHash` never returned) |
| Actors | System Administrator (`ADMIN`); Survey Owner and Respondent (denied `403`) |
| Depends on | F-01 (`AuthService`, `authenticate` DB `isActive` check, `requireRole('ADMIN')`) |
| Not in this feature | Creating/deleting accounts (`D-02`: seeded only), changing roles, or reading any survey/response/summary data (`BR-08`) |

---

## 2. Feature-level design

### 2.1 Workflows

```mermaid
sequenceDiagram
  participant A as Admin UI (/admin/users)
  participant MW as authenticate + requireRole(ADMIN)
  participant US as UserService
  participant DB as PostgreSQL (User)
  A->>MW: PATCH /api/v1/users/{userId} { isActive: false }
  MW->>US: callerId, userId, isActive
  alt userId == callerId and isActive == false
    US-->>A: 409 INVALID_STATE_TRANSITION ("You cannot disable your own account.")
  else target not found / non-UUID
    US-->>A: 404 NOT_FOUND
  else valid toggle
    US->>DB: UPDATE User SET isActive = false WHERE id = userId
    US-->>A: 200 { data: UserSummary }
  end
  Note over DB: Existing JWTs for userId fail authenticate() on next request (401 UNAUTHENTICATED) and login fails (401 INVALID_CREDENTIALS)
```

1. **List accounts (`GET /api/v1/users`):**
   - `authenticate` + `requireRole('ADMIN')`.
   - Validates optional `page` (default `1`) and `pageSize` (default `20`, max `100`; `> 100` → `400 VALIDATION_ERROR`).
   - Selects `{ id, email, displayName, role, isActive, createdAt }` ordered by `createdAt ASC`, `email ASC`. **Never selects or returns `passwordHash`.**
2. **Enable / disable account (`PATCH /api/v1/users/:userId`):**
   - `authenticate` + `requireRole('ADMIN')`.
   - Validate `:userId` is a UUID; non-UUID returns `404 NOT_FOUND` (consistent with SDS Section 5.2 visibility policy).
   - Validate body with strict Zod schema `z.object({ isActive: z.boolean() }).strict()` — unknown or server-owned fields (e.g., `role`, `email`, `passwordHash`, `id`, `userId`) return `400 VALIDATION_ERROR`.
   - Self-disable check (`FR-21`): if `userId === caller.id && body.isActive === false` → return **`409 INVALID_STATE_TRANSITION`** (`"You cannot disable your own account."`) and leave the admin account active (`isActive: true`). *(Calling `{ isActive: true }` on self is idempotent and returns `200`.)*
   - Update `User` where `id = userId`; if no row matches → `404 NOT_FOUND`.
   - Return `200 OK` with `{ id, email, displayName, role, isActive, createdAt }` (no `passwordHash`).
3. **Immediate access revocation (`BR-13`):**
   - Already enforced in `AuthService.login` (`!user.isActive` → `401 INVALID_CREDENTIALS` with the same generic message as wrong password) and `authenticate` middleware (reads `user.isActive` from PostgreSQL on every request; `!user.isActive` → `401 UNAUTHENTICATED`, `DD-04`).
   - Re-enabling (`{ isActive: true }`) immediately allows `POST /api/v1/auth/login` again with the user's existing password; surveys, responses, and participations remain untouched (`BR-12`).
4. **Role isolation (`BR-08`):**
   - `SURVEY_OWNER` and `RESPONDENT` calling `/api/v1/users*` receive `403 FORBIDDEN`.
   - `ADMIN` calling any survey, available-survey, response, my-responses, or summary endpoint continues to receive `403 FORBIDDEN`.

### 2.2 Failure and boundary cases

| Case | Result |
|---|---|
| `ADMIN` lists users (`GET /api/v1/users`) | `200`, `{ data: [...], meta: { page, pageSize, total } }`, no `passwordHash` |
| `ADMIN` disables `resp1` (`PATCH /api/v1/users/{resp1}` `{ isActive: false }`) | `200`, `isActive: false`; `resp1` login → `401 INVALID_CREDENTIALS`; `resp1` pre-existing JWT on any route → `401 UNAUTHENTICATED` |
| `ADMIN` re-enables `resp1` (`{ isActive: true }`) | `200`, `isActive: true`; `resp1` login succeeds (`200`) |
| `ADMIN` tries to disable own account (`userId === caller.id`, `isActive: false`) | `409 INVALID_STATE_TRANSITION`, admin stays `isActive: true` |
| Unknown UUID or non-UUID `userId` | `404 NOT_FOUND` |
| Body with `{ isActive: "false" }` or extra field `{ isActive: false, role: "ADMIN" }` | `400 VALIDATION_ERROR` |
| `SURVEY_OWNER` or `RESPONDENT` calling `/api/v1/users*` | `403 FORBIDDEN` |
| `ADMIN` calling `/api/v1/surveys`, `/available-surveys`, `/my-responses`, `/respondents` | `403 FORBIDDEN` |

### 2.3 Permissions

| Operation | Unauthenticated | Respondent | Survey Owner | Administrator |
|---|---|---|---|---|
| `GET /api/v1/users` | 401 | 403 | 403 | Allow |
| `PATCH /api/v1/users/:userId` | 401 | 403 | 403 | Allow (cannot disable self → `409`) |
| Survey / response / summary routes | 401 | Role-gated | Role-gated | 403 |

---

## 3. UI specification

| Screen | Behavior |
|---|---|
| `/` (Admin redirect) | When `user.role === 'ADMIN'`, `/` redirects to `/admin/users` (replacing Sprint 1 placeholder `/admin` or linking `/admin` → `/admin/users`). Navbar for `ADMIN` shows only `"User Accounts"` (`/admin/users`) and `"Logout"` — zero survey links (`BR-08`). |
| `/admin/users` (`AdminUsersPage.tsx`) | Displays table on desktop (`>= 768 px`) and stacked cards at `360 px` (`NFR-04`) listing `displayName`, `email`, `role` badge (`Survey Owner`, `Respondent`, `Administrator`), `status` badge (`Active`, `Disabled`), `createdAt` (Bangkok time), and an `"Enable"` / `"Disable"` action button per account. For the currently logged-in administrator's own row, `"Disable"` is disabled (with helper label `"Current account"`), preventing accidental self-lockout while the backend still enforces `409` independently. Button disables while pending; `ErrorBanner` shows server `message` and `requestId` on error. |

---

## 4. API specification

### 4.1 `GET /api/v1/users?page=1&pageSize=20` (Administrator)

`200 OK`:

```json
{
  "data": [
    {
      "id": "u-admin1…",
      "email": "admin1@example.edu",
      "displayName": "Admin One",
      "role": "ADMIN",
      "isActive": true,
      "createdAt": "2026-11-12T00:00:00.000Z"
    }
  ],
  "meta": { "page": 1, "pageSize": 20, "total": 6 }
}
```

Errors: `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 FORBIDDEN`.

### 4.2 `PATCH /api/v1/users/{userId}` (Administrator)

Request:

```json
{ "isActive": false }
```

`200 OK`:

```json
{
  "data": {
    "id": "u-resp1…",
    "email": "resp1@example.edu",
    "displayName": "Respondent One",
    "role": "RESPONDENT",
    "isActive": false,
    "createdAt": "2026-11-12T00:00:00.000Z"
  }
}
```

Errors: `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 INVALID_STATE_TRANSITION` (self-disable).

---

## 5. Data specification

**No Prisma migration is required for F-09.** The `User` model (`id`, `email`, `displayName`, `passwordHash`, `role`, `isActive Boolean @default(true)`, `createdAt`) already exists in migration `0001_initial_schema`.

---

## 6. Acceptance criteria

### AC-F09-01 — Administrator lists seeded user accounts without exposing password hashes (FR-21, NFR-08)

**Scenario: list accounts via API and UI**
- **Given** `admin1` is logged in
- **When** `admin1` calls `GET /api/v1/users`
- **Then** `200 OK` returns all accounts with `{ id, email, displayName, role, isActive, createdAt }` and pagination `meta`
- **And** no item in `data` contains `passwordHash` or any `$2b$` hash string
- **When** `admin1` logs into the SPA
- **Then** `/` redirects to `/admin/users`, displaying all accounts with status badges and zero survey/response links in the navbar

### AC-F09-02 — Disabling an account immediately blocks login and rejects existing JWTs; re-enabling restores access (FR-21, BR-13)

**Scenario: disable and re-enable account**
- **Given** `resp1` is active, logs in to obtain valid JWT `T_resp1`, and `admin1` is logged in
- **When** `admin1` sends `PATCH /api/v1/users/{resp1.id}` with `{ "isActive": false }`
- **Then** the response is `200` with `isActive: false`
- **And** `resp1` calling `POST /api/v1/auth/login` receives `401 INVALID_CREDENTIALS` (identical generic message to wrong password)
- **And** `resp1` calling `GET /api/v1/auth/me` or `GET /api/v1/available-surveys` with previously issued JWT `T_resp1` immediately receives `401 UNAUTHENTICATED`
- **When** `admin1` sends `PATCH /api/v1/users/{resp1.id}` with `{ "isActive": true }`
- **Then** `resp1` can log in again (`200 OK`) and existing responses remain intact
- **And** in the UI on `/admin/users`, clicking `"Disable"` updates the badge to `"Disabled"` and clicking `"Enable"` restores `"Active"`

### AC-F09-03 — Self-disable, unknown user, and strict body validation are rejected safely (FR-21, BR-08)

**Scenario: negative and boundary cases on `PATCH /users/{userId}`**
- **Given** `admin1` is logged in
- **When** `admin1` sends `PATCH /api/v1/users/{admin1.id}` with `{ "isActive": false }`
- **Then** the response is `409 INVALID_STATE_TRANSITION` and `admin1.isActive` remains `true` in PostgreSQL
- **When** `admin1` sends `PATCH /api/v1/users/{randomUuid}` or `PATCH /api/v1/users/not-a-uuid`
- **Then** both return `404 NOT_FOUND`
- **When** `admin1` sends `{ "isActive": false, "role": "SURVEY_OWNER" }` or `{}`
- **Then** both return `400 VALIDATION_ERROR` and nothing changes

### AC-F09-04 — Role boundaries protect `/users` and keep Administrator out of survey/response data (BR-08, NFR-05)

**Scenario: role isolation across F-09 and survey routes**
- **Given** `owner1`, `resp1`, and `admin1` are logged in
- **When** `owner1` or `resp1` calls `GET /api/v1/users` or `PATCH /api/v1/users/{resp2.id}`
- **Then** every call returns `403 FORBIDDEN`
- **When** unauthenticated callers hit either route → `401 UNAUTHENTICATED`
- **When** `admin1` calls survey, available-survey, response, or summary endpoints → every call returns `403 FORBIDDEN`

---

## 7. Software Test Specification

| Test ID | AC | Level | Preconditions / input | Action | Expected result | Planned file |
|---|---|---|---|---|---|---|
| `TEST-F09-01` | `AC-F09-01` | API + E2E | Seeded users; `admin1` logged in | API: `GET /api/v1/users` (`page=1&pageSize=20`, `pageSize=101`). E2E: `admin1` logs in and lands on `/admin/users` | API: `200`, all seeded users present, zero `passwordHash` keys/strings; `pageSize=101` → `400`. E2E: redirect `/ -> /admin/users`, accounts & badges rendered, no survey nav links | `tests/integration/users.test.ts`; `tests/e2e/admin-users.spec.ts` |
| `TEST-F09-02` | `AC-F09-02` | **API + DB (TDD) + E2E** | Active `resp1` with valid JWT `T_resp1`; `admin1` logged in | API/DB: `PATCH /users/{resp1}` `isActive: false`, test `POST /auth/login` and `T_resp1` on `/auth/me` & `/available-surveys`; re-enable `isActive: true` and re-login; inspect DB `User.isActive`. E2E: toggle `"Disable"` / `"Enable"` in `/admin/users` and verify `resp1` login fails while disabled | Disabled `resp1` gets `401 INVALID_CREDENTIALS` on login & `401 UNAUTHENTICATED` on `T_resp1`; DB `isActive` reflects toggles; re-enable restores `200` login | `tests/integration/users.test.ts`; `tests/e2e/admin-users.spec.ts` |
| `TEST-F09-03` | `AC-F09-03` | API + DB | `admin1` logged in | `PATCH` own `admin1.id` `{ isActive: false }`; random UUID; non-UUID; strict extra-field body `{ isActive: false, role: "RESPONDENT" }` | Self-disable → `409 INVALID_STATE_TRANSITION` (`admin1` still `isActive: true` in DB); unknown/non-UUID → `404 NOT_FOUND`; invalid/extra-field body → `400 VALIDATION_ERROR` | `tests/integration/users.test.ts` |
| `TEST-F09-04` | `AC-F09-04` | API | `owner1`, `resp1`, `admin1` logged in; `PROTECTED_ROUTES` `#19`–`#20` | Non-admins call `/users*`; unauthenticated calls `/users*`; `admin1` calls survey/response routes; `assertRoutesComplete` | Non-admins → `403`; unauthenticated → `401`; `admin1` on survey/response routes → `403`; route parity passes | `tests/integration/users.test.ts`; `tests/integration/rbac-matrix.test.ts`; `tests/integration/nfr-token-auth.test.ts` |

Related NFR tests: `TEST-NFR-03` (`#19`–`#20` token sweep), `TEST-NFR-04` (`/admin/users` at 360 / 768 / 1280 px), `TEST-NFR-05` (`#19`–`#20` RBAC matrix).

---

## 8. Feature Definition of Done

The Product Definition of Done items D-1 to D-10 (`docs/sprints/sprint-1/definition-of-done.md`) apply. In addition, F-09 is done when:

- `TEST-F09-01` to `TEST-F09-04` pass on the PR head commit, with Red-then-Green commits recorded for `TEST-F09-02`.
- `PROTECTED_ROUTES` (`tests/helpers/routes.ts`) includes routes `#19`–`#20` and passes `TEST-NFR-03` and `TEST-NFR-05`.
- The reviewer has verified in the PR that `UserService` never selects or returns `passwordHash`, self-disable is rejected with `409 INVALID_STATE_TRANSITION`, and `ADMIN` remains blocked (`403`) on all survey/response endpoints.
