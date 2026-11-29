import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { clearDatabase } from '../helpers/db';
import { createUser, createSurveyWithQuestions } from '../helpers/factories';

describe('F-09 System Administrator Account Governance (FR-21, BR-08, BR-13, NFR-05, NFR-08)', () => {
  let owner1: Awaited<ReturnType<typeof createUser>>;
  let owner2: Awaited<ReturnType<typeof createUser>>;
  let resp1: Awaited<ReturnType<typeof createUser>>;
  let resp2: Awaited<ReturnType<typeof createUser>>;
  let resp3: Awaited<ReturnType<typeof createUser>>;
  let admin1: Awaited<ReturnType<typeof createUser>>;

  let survey: Awaited<ReturnType<typeof createSurveyWithQuestions>>;

  let adminToken: string;
  let ownerToken: string;
  let resp1Token: string;

  beforeEach(async () => {
    await clearDatabase();

    owner1 = await createUser({
      email: 'owner1@example.edu',
      displayName: 'Owner One',
      password: 'Password123!',
      role: 'SURVEY_OWNER',
    });
    owner2 = await createUser({
      email: 'owner2@example.edu',
      displayName: 'Owner Two',
      password: 'Password123!',
      role: 'SURVEY_OWNER',
    });
    resp1 = await createUser({
      email: 'resp1@example.edu',
      displayName: 'Respondent One',
      password: 'Password123!',
      role: 'RESPONDENT',
    });
    resp2 = await createUser({
      email: 'resp2@example.edu',
      displayName: 'Respondent Two',
      password: 'Password123!',
      role: 'RESPONDENT',
    });
    resp3 = await createUser({
      email: 'resp3@example.edu',
      displayName: 'Respondent Three',
      password: 'Password123!',
      role: 'RESPONDENT',
    });
    admin1 = await createUser({
      email: 'admin1@example.edu',
      displayName: 'Admin One',
      password: 'Password123!',
      role: 'ADMIN',
    });

    survey = await createSurveyWithQuestions(owner1.id, {
      title: 'F-09 Governance Test Survey',
      mode: 'IDENTIFIED',
      status: 'PUBLISHED',
      questions: [
        {
          type: 'SINGLE_CHOICE',
          text: 'How was the session?',
          required: true,
          options: [{ text: 'Good' }, { text: 'Needs work' }],
        },
      ],
    });

    const [adminLogin, ownerLogin, resp1Login] = await Promise.all([
      request(app).post('/api/v1/auth/login').send({ email: admin1.email, password: 'Password123!' }),
      request(app).post('/api/v1/auth/login').send({ email: owner1.email, password: 'Password123!' }),
      request(app).post('/api/v1/auth/login').send({ email: resp1.email, password: 'Password123!' }),
    ]);

    adminToken = adminLogin.body.data.token;
    ownerToken = ownerLogin.body.data.token;
    resp1Token = resp1Login.body.data.token;
  });

  describe('TEST-F09-01: Administrator lists user accounts without exposing password hashes (AC-F09-01, FR-21, NFR-08)', () => {
    it('returns all accounts ordered by createdAt ASC, email ASC with zero passwordHash or bcrypt hash leaks', async () => {
      const res = await request(app)
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.meta).toEqual({ page: 1, pageSize: 20, total: 6 });
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data).toHaveLength(6);

      const expectedOrder = [owner1, owner2, resp1, resp2, resp3, admin1].sort((a, b) => {
        const diff = a.createdAt.getTime() - b.createdAt.getTime();
        return diff !== 0 ? diff : a.email.localeCompare(b.email);
      });

      expect(res.body.data.map((u: any) => u.id)).toEqual(expectedOrder.map((u) => u.id));

      for (const item of res.body.data) {
        expect(Object.keys(item).sort()).toEqual([
          'createdAt',
          'displayName',
          'email',
          'id',
          'isActive',
          'role',
        ]);
        expect(Number.isNaN(Date.parse(item.createdAt))).toBe(false);
        expect(item.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(item).not.toHaveProperty('passwordHash');
      }

      const raw = JSON.stringify(res.body);
      expect(raw).not.toContain('passwordHash');
      expect(raw).not.toMatch(/\$2[aby]\$\d{2}\$/);
    });

    it('supports pagination slicing and rejects invalid pagination query bounds with 400 VALIDATION_ERROR', async () => {
      const page1Res = await request(app)
        .get('/api/v1/users?page=1&pageSize=2')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(page1Res.status).toBe(200);
      expect(page1Res.body.data).toHaveLength(2);
      expect(page1Res.body.meta).toEqual({ page: 1, pageSize: 2, total: 6 });

      const page2Res = await request(app)
        .get('/api/v1/users?page=2&pageSize=2')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(page2Res.status).toBe(200);
      expect(page2Res.body.data).toHaveLength(2);
      expect(page2Res.body.meta).toEqual({ page: 2, pageSize: 2, total: 6 });

      const page1Ids = new Set(page1Res.body.data.map((u: any) => u.id));
      for (const item of page2Res.body.data) {
        expect(page1Ids.has(item.id)).toBe(false);
      }

      for (const query of ['pageSize=101', 'pageSize=0', 'page=0', 'pageSize=abc']) {
        const badRes = await request(app)
          .get(`/api/v1/users?${query}`)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(badRes.status).toBe(400);
        expect(badRes.body.error.code).toBe('VALIDATION_ERROR');
        expect(Array.isArray(badRes.body.error.details)).toBe(true);
        expect(badRes.body.error.details.length).toBeGreaterThan(0);
      }
    });
  });

  describe('TEST-F09-02 (TDD): Disabling an account immediately blocks login and rejects existing JWTs; re-enabling restores access (AC-F09-02, FR-21, BR-13)', () => {
    it('enforces BR-13 immediately upon disable and restores login while preserving data upon re-enable', async () => {
      // 1. Pre-disable: resp1's JWT works and resp1 submits a response
      const meBefore = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(meBefore.status).toBe(200);

      const availBefore = await request(app)
        .get('/api/v1/available-surveys')
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(availBefore.status).toBe(200);

      const submitRes = await request(app)
        .post(`/api/v1/surveys/${survey.id}/responses`)
        .set('Authorization', `Bearer ${resp1Token}`)
        .send({
          answers: [
            {
              questionId: survey.questions[0].id,
              optionIds: [survey.questions[0].options[0].id],
            },
          ],
        });
      expect(submitRes.status).toBe(201);

      // Capture wrong-password error message for generic parity check
      const wrongPasswordLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: resp1.email, password: 'WrongPassword123!' });
      expect(wrongPasswordLogin.status).toBe(401);
      expect(wrongPasswordLogin.body.error.code).toBe('INVALID_CREDENTIALS');
      const genericInvalidMessage = wrongPasswordLogin.body.error.message;

      // 2. Admin disables resp1
      const disableRes = await request(app)
        .patch(`/api/v1/users/${resp1.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });

      expect(disableRes.status).toBe(200);
      expect(disableRes.body.data.id).toBe(resp1.id);
      expect(disableRes.body.data.isActive).toBe(false);
      expect(disableRes.body.data).not.toHaveProperty('passwordHash');
      expect(JSON.stringify(disableRes.body)).not.toMatch(/\$2[aby]\$\d{2}\$/);

      const dbAfterDisable = await prisma.user.findUnique({ where: { id: resp1.id } });
      expect(dbAfterDisable?.isActive).toBe(false);

      // 3. BR-13 immediate enforcement: pre-existing JWT is rejected immediately
      const meAfterDisable = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(meAfterDisable.status).toBe(401);
      expect(meAfterDisable.body.error.code).toBe('UNAUTHENTICATED');
      expect(meAfterDisable.headers['x-request-id']).toBe(meAfterDisable.body.error.requestId);
      expect(meAfterDisable.body.data).toBeUndefined();

      const availAfterDisable = await request(app)
        .get('/api/v1/available-surveys')
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(availAfterDisable.status).toBe(401);
      expect(availAfterDisable.body.error.code).toBe('UNAUTHENTICATED');

      // 4. Fresh login is blocked with identical generic message
      const loginAfterDisable = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: resp1.email, password: 'Password123!' });
      expect(loginAfterDisable.status).toBe(401);
      expect(loginAfterDisable.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(loginAfterDisable.body.error.message).toBe(genericInvalidMessage);

      // 5. Admin re-enables resp1
      const enableRes = await request(app)
        .patch(`/api/v1/users/${resp1.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: true });

      expect(enableRes.status).toBe(200);
      expect(enableRes.body.data.id).toBe(resp1.id);
      expect(enableRes.body.data.isActive).toBe(true);

      const dbAfterEnable = await prisma.user.findUnique({ where: { id: resp1.id } });
      expect(dbAfterEnable?.isActive).toBe(true);

      // 6. Fresh login succeeds and existing responses remain intact (BR-12)
      const loginAfterEnable = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: resp1.email, password: 'Password123!' });
      expect(loginAfterEnable.status).toBe(200);
      const restoredToken = loginAfterEnable.body.data.token;
      expect(restoredToken).toBeTruthy();

      const myResponsesRes = await request(app)
        .get('/api/v1/my-responses')
        .set('Authorization', `Bearer ${restoredToken}`);
      expect(myResponsesRes.status).toBe(200);
      expect(myResponsesRes.body.data.some((r: any) => r.surveyId === survey.id)).toBe(true);
    });
  });

  describe('TEST-F09-03: Self-disable, unknown/non-UUID userId, and strict body validation are rejected safely (AC-F09-03, FR-21, BR-08)', () => {
    it('rejects self-disable with 409 INVALID_STATE_TRANSITION and leaves admin active', async () => {
      const res = await request(app)
        .patch(`/api/v1/users/${admin1.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATE_TRANSITION');
      expect(res.body.error.message).toBe('You cannot disable your own account.');
      expect(res.headers['x-request-id']).toBe(res.body.error.requestId);

      const dbAdmin = await prisma.user.findUnique({ where: { id: admin1.id } });
      expect(dbAdmin?.isActive).toBe(true);

      const meRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(meRes.status).toBe(200);
    });

    it('treats self-enable { isActive: true } as idempotent and returns 200 OK', async () => {
      const res = await request(app)
        .patch(`/api/v1/users/${admin1.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: true });

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(admin1.id);
      expect(res.body.data.isActive).toBe(true);
      expect(res.body.data).not.toHaveProperty('passwordHash');
    });

    it('returns identical 404 NOT_FOUND shape for unknown UUID and non-UUID userId', async () => {
      const unknownRes = await request(app)
        .patch(`/api/v1/users/${crypto.randomUUID()}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });

      const nonUuidRes = await request(app)
        .patch('/api/v1/users/not-a-uuid')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });

      for (const res of [unknownRes, nonUuidRes]) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
        expect(res.body.error.message).toBe('User not found.');
        expect(res.body.data).toBeUndefined();
        expect(res.headers['x-request-id']).toBe(res.body.error.requestId);
      }

      expect(Object.keys(unknownRes.body.error).sort()).toEqual(
        Object.keys(nonUuidRes.body.error).sort()
      );
    });

    it.each([
      ['empty body', {}],
      ['string boolean', { isActive: 'false' }],
      ['extra role field', { isActive: false, role: 'RESPONDENT' }],
      ['extra email field', { isActive: false, email: 'evil@example.edu' }],
      ['extra passwordHash field', { isActive: false, passwordHash: 'x' }],
      ['extra id field', { isActive: false, id: '11111111-1111-1111-1111-111111111111' }],
      ['extra userId field', { isActive: false, userId: '22222222-2222-2222-2222-222222222222' }],
    ])('rejects invalid or strict extra-field body (%s) with 400 VALIDATION_ERROR and mutates nothing', async (_label, payload) => {
      const res = await request(app)
        .patch(`/api/v1/users/${resp1.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(payload);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
      expect(res.body.error.details.length).toBeGreaterThan(0);

      const dbUser = await prisma.user.findUnique({ where: { id: resp1.id } });
      expect(dbUser?.isActive).toBe(true);
    });
  });

  describe('TEST-F09-04: Role boundaries protect /api/v1/users and keep ADMIN out of survey/response routes (AC-F09-04, BR-08, NFR-05)', () => {
    it('forbids SURVEY_OWNER and RESPONDENT on /api/v1/users endpoints with 403 FORBIDDEN', async () => {
      for (const token of [ownerToken, resp1Token]) {
        const listRes = await request(app)
          .get('/api/v1/users')
          .set('Authorization', `Bearer ${token}`);
        expect(listRes.status).toBe(403);
        expect(listRes.body.error.code).toBe('FORBIDDEN');
        expect(listRes.body.data).toBeUndefined();

        const patchRes = await request(app)
          .patch(`/api/v1/users/${resp2.id}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ isActive: false });
        expect(patchRes.status).toBe(403);
        expect(patchRes.body.error.code).toBe('FORBIDDEN');
        expect(patchRes.body.data).toBeUndefined();
      }

      const dbResp2 = await prisma.user.findUnique({ where: { id: resp2.id } });
      expect(dbResp2?.isActive).toBe(true);
    });

    it('rejects unauthenticated callers on /api/v1/users endpoints with 401 UNAUTHENTICATED', async () => {
      const listRes = await request(app).get('/api/v1/users');
      expect(listRes.status).toBe(401);
      expect(listRes.body.error.code).toBe('UNAUTHENTICATED');

      const patchRes = await request(app)
        .patch(`/api/v1/users/${resp2.id}`)
        .send({ isActive: false });
      expect(patchRes.status).toBe(401);
      expect(patchRes.body.error.code).toBe('UNAUTHENTICATED');

      const dbResp2 = await prisma.user.findUnique({ where: { id: resp2.id } });
      expect(dbResp2?.isActive).toBe(true);
    });

    it('keeps ADMIN forbidden (403 FORBIDDEN) on all survey, available-survey, response, and respondent endpoints', async () => {
      const endpoints: Array<{ method: 'get' | 'post'; path: string; body?: any }> = [
        { method: 'get', path: '/api/v1/surveys' },
        { method: 'post', path: '/api/v1/surveys', body: { title: 'Admin attempt' } },
        { method: 'get', path: `/api/v1/surveys/${survey.id}` },
        { method: 'get', path: `/api/v1/surveys/${survey.id}/summary` },
        { method: 'get', path: '/api/v1/available-surveys' },
        { method: 'get', path: '/api/v1/my-responses' },
        { method: 'get', path: '/api/v1/respondents' },
      ];

      for (const ep of endpoints) {
        const req = request(app)[ep.method](ep.path).set('Authorization', `Bearer ${adminToken}`);
        if (ep.body) {
          req.send(ep.body);
        }
        const res = await req;
        expect(res.status, `Expected 403 for ADMIN on ${ep.method.toUpperCase()} ${ep.path}`).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
        expect(res.body.data).toBeUndefined();
      }
    });
  });
});
