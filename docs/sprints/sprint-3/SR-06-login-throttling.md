# SR-06 System Responsibility Contract: Login Throttling & Final Accessibility / Cloud NFR Verification

**Sprint:** 3 *(Final Delivery by 13 Dec 2026)* | **File:** `docs/sprints/sprint-3/SR-06-login-throttling.md` | **Version:** 1.0 | **Date:** 29 November 2026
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
| System Responsibility | SR-06 Login Throttling (`NFR-11`), plus Sprint 3 verification alignment for SR-03 (`NFR-12` Accessibility) & Cloud NFRs (`NFR-01`, `NFR-04`, `NFR-07`) |
| Non-Functional Requirements | NFR-11 Login throttling (primary), NFR-12 Accessibility basics (verification plan) |
| Business Rules | BR-08 / FR-05 (generic failure & 429 messages never reveal whether an email exists) |
| Actors | Unauthenticated visitor (on `POST /api/v1/auth/login`), All authenticated users (accessibility) |
| Depends on | F-01 (`POST /api/v1/auth/login`, `config/env.ts`), `errorHandler.ts` |
| Not in this contract | Account lockouts persisted across Cloud Run instances (`DD-18` explicitly uses per-instance in-memory rate limiting via `express-rate-limit`) |

---

## 2. Feature-level design

### 2.1 Login throttling (`NFR-11`, `SDS` Section 6, `DD-18`)

- **Express proxy trust:** `app.set('trust proxy', 1)` in `server/src/app.ts` so Express extracts the real client IP behind Cloud Run's single load-balancer hop (and honors standard `X-Forwarded-For` when present in tests/GCP).
- **Rate limiter middleware (`express-rate-limit`) on `POST /api/v1/auth/login`:**
  - `windowMs`: `config.LOGIN_RATE_WINDOW_SECONDS * 1000` (default `60` seconds = `60,000 ms`; shortened in test profile, e.g. `1`–`2` seconds, so window reset is tested deterministically without slow sleeps).
  - `limit` (`max`): `config.LOGIN_RATE_MAX_FAILED` (default `10`).
  - `skipSuccessfulRequests: true`: **only failed login attempts** (`401 INVALID_CREDENTIALS` or `400 VALIDATION_ERROR` on login) count toward the 10-attempt limit (`NFR-11`), so legitimate users succeeding on attempt 1 do not exhaust the quota for a shared NAT IP.
  - Key generator: normalized client IP (`req.ip`). Requests from a different IP maintain an independent counter and remain unaffected.
  - Exceeding the limit invokes the standard `RateLimitedError` (`429 RATE_LIMITED`) formatted via the central error shape:
    `{ "error": { "code": "RATE_LIMITED", "message": "Too many failed login attempts. Please try again later.", "requestId": "<uuid>" } }` with `X-Request-Id` header echoed.
  - **Zero email enumeration:** Both `401` and `429` messages are generic and identical regardless of whether the submitted email exists.
- **Test-suite isolation note:** Integration tests outside `nfr-throttling.test.ts` must not accidentally trip the shared `127.0.0.1` IP limit; `NODE_ENV=test` / test helpers either use unique `X-Forwarded-For` IPs per test file or reset/configure `LOGIN_RATE_MAX_FAILED` cleanly via `createApp(config)`.

### 2.2 Sprint 3 Accessibility & Cloud NFR verification (`NFR-12`, `SR-03`)

- **`TEST-NFR-12` (`NFR-12`):** Automated Playwright + `@axe-core/playwright` accessibility audit across all main journeys (`/login`, `/available`, `/available/:id`, `/my-responses`, `/my-surveys`, `/my-surveys/new`, `/my-surveys/:id/summary`, `/admin/users`) asserting `0` violations of impact `"serious"` or `"critical"`, paired with one full keyboard-only (`Tab`, `Shift+Tab`, `Space`, `Enter`) login-and-submit E2E journey (`tests/e2e/a11y.spec.ts`).

---

## 3. UI specification

| Screen | Behavior |
|---|---|
| `/login` | When `POST /api/v1/auth/login` returns `429 RATE_LIMITED`, `ErrorBanner` renders the generic server `message` (`"Too many failed login attempts. Please try again later."`) and `requestId`, and re-enables the submit button after the response completes. |
| All main screens (`NFR-12`) | Visible `<label>` associated with every form control, clear focus outlines, semantic landmarks (`header`, `nav`, `main`), and full keyboard operability verified by `TEST-NFR-12`. |

---

## 4. API specification

### 4.1 `POST /api/v1/auth/login` (throttled response)

After `LOGIN_RATE_MAX_FAILED` (default `10`) failed attempts from one IP within `LOGIN_RATE_WINDOW_SECONDS` (default `60`), the 11th request returns `429 Too Many Requests`:

```json
{
  "error": {
    "code": "RATE_LIMITED",
    "message": "Too many failed login attempts. Please try again later.",
    "requestId": "c1a9f2d4-…"
  }
}
```

Headers include `X-Request-Id` matching `error.requestId` and standard `Retry-After` / `RateLimit-*` headers.

---

## 5. Data specification

**No Prisma migration is required for SR-06.** Per `DD-18`, login throttling uses an in-memory store inside `express-rate-limit` per Cloud Run instance. Environment variables `LOGIN_RATE_MAX_FAILED` (default `10`) and `LOGIN_RATE_WINDOW_SECONDS` (default `60`) are already defined and validated in `server/src/config/env.ts` and documented in `.env.example`.

---

## 6. Acceptance criteria

### AC-SR06-01 — Failed login attempts are throttled per IP and reset after the configured window (NFR-11)

**Scenario: 10 failed logins allowed, 11th returns 429, other IP unaffected, resets after window**
- **Given** `LOGIN_RATE_MAX_FAILED = 10` and `LOGIN_RATE_WINDOW_SECONDS = W` (e.g., `2` seconds in test config, `60` seconds in default config)
- **When** IP `203.0.113.10` sends 10 failed `POST /api/v1/auth/login` requests (mix of unknown email and wrong password)
- **Then** all 10 return `401 INVALID_CREDENTIALS`
- **When** IP `203.0.113.10` sends an 11th `POST /api/v1/auth/login` request (even with valid credentials) within window `W`
- **Then** the response is `429 RATE_LIMITED` in the central error format (`code`, `message`, `requestId` matching `X-Request-Id`) with a generic message that does not reveal email existence
- **When** a different IP `203.0.113.20` sends a valid `POST /api/v1/auth/login` immediately
- **Then** it succeeds (`200 OK`)
- **When** window `W` elapses and IP `203.0.113.10` sends a valid `POST /api/v1/auth/login`
- **Then** it succeeds (`200 OK`)

---

## 7. Software Test Specification

| Test ID | AC / NFR | Level | Preconditions / input | Action | Expected result | Planned file |
|---|---|---|---|---|---|---|
| `TEST-NFR-11` | `AC-SR06-01` / `NFR-11` | API | Express app configured with `LOGIN_RATE_MAX_FAILED = 10`, `LOGIN_RATE_WINDOW_SECONDS = 2`, `trust proxy = 1` | Send 10 failed logins from IP A; send 11th login from IP A; send valid login from IP B; wait > 2s and send valid login from IP A | First 10 → `401`; 11th → `429 RATE_LIMITED` (central error body + `X-Request-Id`, no email leak); IP B → `200`; IP A after window → `200` | `tests/integration/nfr-throttling.test.ts` |
| `TEST-NFR-12` | `NFR-12` *(ref)* | E2E (Accessibility) | Seeded accounts & open survey | Run `@axe-core/playwright` on main journeys + complete login-and-submit using keyboard only (`Tab`/`Space`/`Enter`) | `0` violations of impact `"serious"` or `"critical"` across all scanned screens; keyboard-only submission reaches confirmation | `tests/e2e/a11y.spec.ts` |

---

## 8. Feature Definition of Done

The Product Definition of Done items D-1 to D-10 (`docs/sprints/sprint-1/definition-of-done.md`) apply. In addition, SR-06 is done when:

- `TEST-NFR-11` passes on the PR head commit and default production values (`10` failed attempts / `60` seconds) are preserved in `config/env.ts` and `.env.example`.
- `TEST-NFR-12` passes (`0` serious/critical axe violations + keyboard-only E2E) prior to `v1.0.0`.
- The reviewer has verified in the PR that `trust proxy` is set to `1`, successful logins are skipped by the failure limiter, and existing test suites remain isolated from rate-limit interference.
