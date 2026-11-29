import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { clearDatabase } from '../helpers/db';
import {
  createUser,
  createSurveyWithQuestions,
} from '../helpers/factories';

async function loginAs(email: string, password: string = 'Password123!') {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });
  expect(res.status).toBe(200);
  return res.body.data.token as string;
}

describe('F-05 Eligibility Integration Tests', () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  describe('TEST-F05-05: Respondent Picker & Eligibility Validation (AC-F05-05, FR-15)', () => {
    it('GET /api/v1/respondents returns active RESPONDENT accounts only sorted by displayName without passwordHash', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        displayName: 'Owner One',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      await createUser({
        email: 'owner2@example.edu',
        displayName: 'Owner Two',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      await createUser({
        email: 'admin1@example.edu',
        displayName: 'Admin One',
        password: 'Password123!',
        role: 'ADMIN',
      });
      const respB = await createUser({
        email: 'resp2@example.edu',
        displayName: 'Charlie Respondent',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const respA = await createUser({
        email: 'resp1@example.edu',
        displayName: 'Alice Respondent',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const respC = await createUser({
        email: 'resp3@example.edu',
        displayName: 'Bob Respondent',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const inactiveResp = await createUser({
        email: 'inactive@example.edu',
        displayName: 'Disabled Respondent',
        password: 'Password123!',
        role: 'RESPONDENT',
        isActive: false,
      });

      const ownerToken = await loginAs(owner1.email);

      const res = await request(app)
        .get('/api/v1/respondents')
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
      expect(res.body.data.map((u: any) => u.id)).toEqual([respA.id, respC.id, respB.id]);

      for (const item of res.body.data) {
        expect(Object.keys(item).sort()).toEqual(['displayName', 'email', 'id']);
        expect(item.passwordHash).toBeUndefined();
      }
      const raw = JSON.stringify(res.body);
      expect(raw).not.toContain('passwordHash');
      expect(raw).not.toContain(inactiveResp.id);
      expect(raw).not.toContain('owner2@example.edu');
      expect(raw).not.toContain('admin1@example.edu');
    });

    it('updates eligibility (SELECTED and ALL) on DRAFT and open PUBLISHED surveys and validates inputs', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const owner2 = await createUser({
        email: 'owner2@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const admin1 = await createUser({
        email: 'admin1@example.edu',
        password: 'Password123!',
        role: 'ADMIN',
      });
      const resp1 = await createUser({
        email: 'resp1@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const inactiveResp = await createUser({
        email: 'inactive@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
        isActive: false,
      });

      const ownerToken = await loginAs(owner1.email);

      const draft = await createSurveyWithQuestions(owner1.id, {
        title: 'Draft Eligibility',
        status: 'DRAFT',
      });
      const openPub = await createSurveyWithQuestions(owner1.id, {
        title: 'Published Eligibility',
        status: 'PUBLISHED',
      });

      // Set SELECTED on DRAFT and open PUBLISHED
      for (const survey of [draft, openPub]) {
        const putSelected = await request(app)
          .put(`/api/v1/surveys/${survey.id}/eligibility`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            eligibility: 'SELECTED',
            respondentIds: [resp1.id, resp2.id],
          });

        expect(putSelected.status).toBe(200);
        expect(putSelected.body.data.surveyId).toBe(survey.id);
        expect(putSelected.body.data.eligibility).toBe('SELECTED');
        expect(putSelected.body.data.respondentIds).toEqual(
          expect.arrayContaining([resp1.id, resp2.id])
        );

        const rows = await prisma.surveyEligibility.findMany({
          where: { surveyId: survey.id },
        });
        expect(rows.map((r) => r.respondentId).sort()).toEqual([resp1.id, resp2.id].sort());

        const detailRes = await request(app)
          .get(`/api/v1/surveys/${survey.id}`)
          .set('Authorization', `Bearer ${ownerToken}`);
        expect(detailRes.status).toBe(200);
        expect(detailRes.body.data.eligibility).toBe('SELECTED');
        expect((detailRes.body.data as Record<string, unknown>).eligibleRespondentIds).toEqual(
          expect.arrayContaining([resp1.id, resp2.id])
        );
      }

      // Switch open PUBLISHED back to ALL
      const putAll = await request(app)
        .put(`/api/v1/surveys/${openPub.id}/eligibility`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ eligibility: 'ALL' });

      expect(putAll.status).toBe(200);
      expect(putAll.body.data).toEqual({
        surveyId: openPub.id,
        eligibility: 'ALL',
        respondentIds: [],
      });
      expect(await prisma.surveyEligibility.count({ where: { surveyId: openPub.id } })).toBe(0);

      // Invalid SELECTED / ALL payloads -> 400 VALIDATION_ERROR
      const invalidBodies: Array<Record<string, unknown>> = [
        { eligibility: 'SELECTED', respondentIds: [] },
        { eligibility: 'SELECTED' },
        { eligibility: 'SELECTED', respondentIds: [resp1.id, resp1.id] },
        { eligibility: 'SELECTED', respondentIds: ['not-a-uuid'] },
        { eligibility: 'SELECTED', respondentIds: [owner2.id] },
        { eligibility: 'SELECTED', respondentIds: [admin1.id] },
        { eligibility: 'SELECTED', respondentIds: [inactiveResp.id] },
        { eligibility: 'SELECTED', respondentIds: [crypto.randomUUID()] },
        { eligibility: 'ALL', respondentIds: [resp1.id] },
      ];

      for (const badBody of invalidBodies) {
        const res = await request(app)
          .put(`/api/v1/surveys/${openPub.id}/eligibility`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send(badBody);

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(res.body.error.details).toEqual(
          expect.arrayContaining([expect.objectContaining({ field: 'respondentIds' })])
        );
      }

      // Strict body check rejects server-owned fields
      const strictRes = await request(app)
        .put(`/api/v1/surveys/${openPub.id}/eligibility`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ eligibility: 'ALL', ownerId: owner2.id });
      expect(strictRes.status).toBe(400);
      expect(strictRes.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects PUT /eligibility on CLOSED surveys (manual, quota, expired) with 409 INVALID_STATE_TRANSITION', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const ownerToken = await loginAs(owner1.email);
      const respToken = await loginAs(resp1.email);

      const manualClosed = await createSurveyWithQuestions(owner1.id, {
        title: 'Closed Eligibility',
        status: 'CLOSED',
      });

      const quotaClosed = await createSurveyWithQuestions(owner1.id, {
        title: 'Quota Closed Eligibility',
        status: 'PUBLISHED',
        maxResponses: 1,
        questions: [{ type: 'RATING', text: 'Rate' }],
      });
      const submitRes = await request(app)
        .post(`/api/v1/surveys/${quotaClosed.id}/responses`)
        .set('Authorization', `Bearer ${respToken}`)
        .send({ answers: [{ questionId: quotaClosed.questions[0].id, rating: 5 }] });
      expect(submitRes.status).toBe(201);

      const expiredClosed = await createSurveyWithQuestions(owner1.id, {
        title: 'Expired Eligibility',
        status: 'PUBLISHED',
        closeAt: new Date(Date.now() - 60_000),
      });

      for (const survey of [manualClosed, quotaClosed, expiredClosed]) {
        const res = await request(app)
          .put(`/api/v1/surveys/${survey.id}/eligibility`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ eligibility: 'SELECTED', respondentIds: [resp1.id] });

        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('INVALID_STATE_TRANSITION');
      }
    });
  });

  describe('TEST-F05-06: Selected Eligibility Enforcement & Response Retention (TDD, AC-F05-06, FR-15, FR-08, BR-09, BR-12)', () => {
    it('hides SELECTED survey from unlisted respondents (404 identical to missing UUID) while allowing listed respondents', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp1Token = await loginAs(resp1.email);
      const resp2Token = await loginAs(resp2.email);

      const restricted = await createSurveyWithQuestions(owner1.id, {
        title: 'Selected Only Survey',
        status: 'PUBLISHED',
        eligibility: 'SELECTED',
        questions: [{ type: 'RATING', text: 'Rate restricted survey' }],
      });
      await prisma.surveyEligibility.create({
        data: { surveyId: restricted.id, respondentId: resp1.id },
      });

      // Unlisted resp2 cannot discover, open, or submit
      const resp2List = await request(app)
        .get('/api/v1/available-surveys')
        .set('Authorization', `Bearer ${resp2Token}`);
      expect(resp2List.status).toBe(200);
      expect(resp2List.body.data.some((s: any) => s.id === restricted.id)).toBe(false);

      const resp2Form = await request(app)
        .get(`/api/v1/available-surveys/${restricted.id}`)
        .set('Authorization', `Bearer ${resp2Token}`);
      const missingForm = await request(app)
        .get(`/api/v1/available-surveys/${crypto.randomUUID()}`)
        .set('Authorization', `Bearer ${resp2Token}`);
      expect(resp2Form.status).toBe(404);
      expect(resp2Form.body.error.code).toBe('NOT_FOUND');
      expect(resp2Form.body.error.message).toBe(missingForm.body.error.message);

      const resp2Submit = await request(app)
        .post(`/api/v1/surveys/${restricted.id}/responses`)
        .set('Authorization', `Bearer ${resp2Token}`)
        .send({ answers: [{ questionId: restricted.questions[0].id, rating: 4 }] });
      expect(resp2Submit.status).toBe(404);
      expect(resp2Submit.body.error.code).toBe('NOT_FOUND');
      expect(await prisma.response.count({ where: { surveyId: restricted.id } })).toBe(0);

      // Listed resp1 sees, opens, and submits
      const resp1List = await request(app)
        .get('/api/v1/available-surveys')
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(resp1List.status).toBe(200);
      expect(resp1List.body.data.some((s: any) => s.id === restricted.id)).toBe(true);

      const resp1Form = await request(app)
        .get(`/api/v1/available-surveys/${restricted.id}`)
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(resp1Form.status).toBe(200);

      const resp1Submit = await request(app)
        .post(`/api/v1/surveys/${restricted.id}/responses`)
        .set('Authorization', `Bearer ${resp1Token}`)
        .send({ answers: [{ questionId: restricted.questions[0].id, rating: 5 }] });
      expect(resp1Submit.status).toBe(201);
    });

    it('preserves existing responses in summary and /my-responses when a respondent is removed from eligibility (BR-12, FR-09)', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });

      const ownerToken = await loginAs(owner1.email);
      const resp1Token = await loginAs(resp1.email);
      const resp2Token = await loginAs(resp2.email);

      const survey = await createSurveyWithQuestions(owner1.id, {
        title: 'Dynamic Eligibility Survey',
        status: 'PUBLISHED',
        questions: [{ type: 'RATING', text: 'Rate dynamic eligibility' }],
      });
      const qId = survey.questions[0].id;

      // 1. Restrict to [resp1]
      const setResp1 = await request(app)
        .put(`/api/v1/surveys/${survey.id}/eligibility`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ eligibility: 'SELECTED', respondentIds: [resp1.id] });
      expect(setResp1.status).toBe(200);

      // 2. resp2 blocked, resp1 submits
      const resp2Blocked = await request(app)
        .post(`/api/v1/surveys/${survey.id}/responses`)
        .set('Authorization', `Bearer ${resp2Token}`)
        .send({ answers: [{ questionId: qId, rating: 3 }] });
      expect(resp2Blocked.status).toBe(404);

      const resp1Submit = await request(app)
        .post(`/api/v1/surveys/${survey.id}/responses`)
        .set('Authorization', `Bearer ${resp1Token}`)
        .send({ answers: [{ questionId: qId, rating: 5 }] });
      expect(resp1Submit.status).toBe(201);

      // 3. Change eligibility to [resp2] (removing resp1)
      const setResp2 = await request(app)
        .put(`/api/v1/surveys/${survey.id}/eligibility`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ eligibility: 'SELECTED', respondentIds: [resp2.id] });
      expect(setResp2.status).toBe(200);

      // 4. Owner summary and responseCount still retain resp1's response
      const detailAfter = await request(app)
        .get(`/api/v1/surveys/${survey.id}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(detailAfter.status).toBe(200);
      expect(detailAfter.body.data.responseCount).toBe(1);

      const summaryAfter = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(summaryAfter.status).toBe(200);
      expect(summaryAfter.body.data.totalResponses).toBe(1);
      expect(summaryAfter.body.data.questions[0].mean).toBe(5);

      // 5. Removed resp1 no longer sees survey in /available-surveys, but retains /my-responses and /my-response
      const resp1Available = await request(app)
        .get('/api/v1/available-surveys')
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(resp1Available.status).toBe(200);
      expect(resp1Available.body.data.some((s: any) => s.id === survey.id)).toBe(false);

      const resp1History = await request(app)
        .get('/api/v1/my-responses')
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(resp1History.status).toBe(200);
      expect(resp1History.body.data.some((r: any) => r.surveyId === survey.id)).toBe(true);

      const resp1Detail = await request(app)
        .get(`/api/v1/surveys/${survey.id}/my-response`)
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(resp1Detail.status).toBe(200);
      expect(resp1Detail.body.data.answers[0].rating).toBe(5);

      // 6. Newly listed resp2 sees and submits
      const resp2Available = await request(app)
        .get('/api/v1/available-surveys')
        .set('Authorization', `Bearer ${resp2Token}`);
      expect(resp2Available.status).toBe(200);
      expect(resp2Available.body.data.some((s: any) => s.id === survey.id)).toBe(true);

      const resp2Submit = await request(app)
        .post(`/api/v1/surveys/${survey.id}/responses`)
        .set('Authorization', `Bearer ${resp2Token}`)
        .send({ answers: [{ questionId: qId, rating: 3 }] });
      expect(resp2Submit.status).toBe(201);

      const summaryFinal = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(summaryFinal.status).toBe(200);
      expect(summaryFinal.body.data.totalResponses).toBe(2);
      expect(summaryFinal.body.data.questions[0].mean).toBe(4);
    });
  });
});
