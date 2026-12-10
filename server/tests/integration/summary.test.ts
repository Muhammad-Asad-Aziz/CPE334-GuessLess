import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { calendarDay } from '../../src/domain/calendarDay';
import { clearDatabase } from '../helpers/db';
import {
  createUser,
  createSurvey,
  createQuestion,
  createOption,
  createSurveyWithQuestions,
  createResponse,
} from '../helpers/factories';

async function loginAs(email: string, password: string = 'Password123!') {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });
  expect(res.status).toBe(200);
  return res.body.data.token as string;
}

function stripRequestId(body: any) {
  if (!body || typeof body !== 'object') return body;
  const copy = { ...body };
  if (copy.error && typeof copy.error === 'object') {
    const { requestId: _omit, ...restError } = copy.error;
    copy.error = restError;
  }
  return copy;
}

describe('F-04 Aggregate Survey Results Summary Integration Tests', () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  describe('TEST-F04-02: summary values, empty, and draft (AC-F04-02, FR-04)', () => {
    it('returns exact aggregate metrics before and after close with zero respondent PII', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        displayName: 'Owner One',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1@example.edu',
        displayName: 'Respondent One',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2@example.edu',
        displayName: 'Respondent Two',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp3 = await createUser({
        email: 'resp3@example.edu',
        displayName: 'Respondent Three',
        password: 'Password123!',
        role: 'RESPONDENT',
      });

      const survey = await createSurveyWithQuestions(owner1.id, {
        title: 'Seed: CPE334 Course Evaluation',
        status: 'PUBLISHED',
        questions: [
          {
            type: 'SINGLE_CHOICE',
            text: 'How was the lab workload?',
            required: true,
            options: [
              { text: 'Too light' },
              { text: 'About right' },
              { text: 'Too heavy' },
            ],
          },
          {
            type: 'RATING',
            text: 'Rate the course overall',
            required: true,
          },
        ],
      });

      const q1 = survey.questions[0];
      const q2 = survey.questions[1];
      const [optLight, optRight, optHeavy] = q1.options;

      // Seed 3 responses directly via factory: Q1 = About right, About right, Too heavy; Q2 = 4, 5, 5
      const submittedAt = new Date();
      const expectedDay = calendarDay(submittedAt);
      await createResponse(
        survey.id,
        resp1.id,
        [
          { questionId: q1.id, optionId: optRight.id },
          { questionId: q2.id, ratingValue: 4 },
        ],
        submittedAt
      );
      await createResponse(
        survey.id,
        resp2.id,
        [
          { questionId: q1.id, optionId: optRight.id },
          { questionId: q2.id, ratingValue: 5 },
        ],
        submittedAt
      );
      await createResponse(
        survey.id,
        resp3.id,
        [
          { questionId: q1.id, optionId: optHeavy.id },
          { questionId: q2.id, ratingValue: 5 },
        ],
        submittedAt
      );

      const ownerToken = await loginAs(owner1.email);

      const pubRes = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(pubRes.status).toBe(200);
      expect(pubRes.headers['x-request-id']).toBeTruthy();

      const pubData = pubRes.body.data;
      expect(pubData).toEqual({
        surveyId: survey.id,
        title: 'Seed: CPE334 Course Evaluation',
        status: 'PUBLISHED',
        mode: 'IDENTIFIED',
        totalResponses: 3,
        maxResponses: null,
        suppressed: false,
        suppressionReason: null,
        countsOnly: false,
        dailyCounts: [{ day: expectedDay, count: 3 }],
        questions: [
          {
            questionId: q1.id,
            position: 1,
            text: 'How was the lab workload?',
            type: 'SINGLE_CHOICE',
            answered: 3,
            options: [
              { optionId: optLight.id, text: 'Too light', count: 0, percent: 0 },
              { optionId: optRight.id, text: 'About right', count: 2, percent: 66.7 },
              { optionId: optHeavy.id, text: 'Too heavy', count: 1, percent: 33.3 },
            ],
          },
          {
            questionId: q2.id,
            position: 2,
            text: 'Rate the course overall',
            type: 'RATING',
            answered: 3,
            mean: 4.67,
            distribution: { '1': 0, '2': 0, '3': 0, '4': 1, '5': 2 },
          },
        ],
      });

      const serialized = JSON.stringify(pubRes.body);
      for (const sensitive of [
        resp1.id,
        resp2.id,
        resp3.id,
        resp1.displayName,
        resp2.displayName,
        resp3.displayName,
        resp1.email,
        resp2.email,
        resp3.email,
        owner1.id,
      ]) {
        expect(serialized).not.toContain(sensitive);
      }

      // Close survey and verify identical summary metrics with CLOSED status
      const closeRes = await request(app)
        .post(`/api/v1/surveys/${survey.id}/close`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(closeRes.status).toBe(200);

      const closedRes = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(closedRes.status).toBe(200);
      expect(closedRes.body.data).toEqual({
        ...pubData,
        status: 'CLOSED',
      });
    });

    it('returns 200 with zero counts and null percentages/means for an empty published survey', async () => {
      const owner1 = await createUser({
        email: 'owner-empty@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });

      const emptySurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Empty Published Survey',
        status: 'PUBLISHED',
        questions: [
          {
            type: 'SINGLE_CHOICE',
            text: 'Did you attend?',
            required: true,
            options: [{ text: 'Yes' }, { text: 'No' }],
          },
          {
            type: 'RATING',
            text: 'Overall score',
            required: true,
          },
        ],
      });

      const ownerToken = await loginAs(owner1.email);
      const res = await request(app)
        .get(`/api/v1/surveys/${emptySurvey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        surveyId: emptySurvey.id,
        title: 'Empty Published Survey',
        status: 'PUBLISHED',
        mode: 'IDENTIFIED',
        totalResponses: 0,
        maxResponses: null,
        suppressed: false,
        suppressionReason: null,
        countsOnly: false,
        dailyCounts: [],
        questions: [
          {
            questionId: emptySurvey.questions[0].id,
            position: 1,
            text: 'Did you attend?',
            type: 'SINGLE_CHOICE',
            answered: 0,
            options: [
              {
                optionId: emptySurvey.questions[0].options[0].id,
                text: 'Yes',
                count: 0,
                percent: null,
              },
              {
                optionId: emptySurvey.questions[0].options[1].id,
                text: 'No',
                count: 0,
                percent: null,
              },
            ],
          },
          {
            questionId: emptySurvey.questions[1].id,
            position: 2,
            text: 'Overall score',
            type: 'RATING',
            answered: 0,
            mean: null,
            distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
          },
        ],
      });
    });

    it('computes optional question percentages over answered count and respects closeAt effective status', async () => {
      const owner1 = await createUser({
        email: 'owner-opt@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp-opt1@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp-opt2@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });

      const survey = await createSurveyWithQuestions(owner1.id, {
        title: 'Optional & Past CloseAt Survey',
        status: 'PUBLISHED',
        closeAt: new Date(Date.now() - 60_000),
        questions: [
          {
            type: 'SINGLE_CHOICE',
            text: 'Required choice',
            required: true,
            options: [{ text: 'A' }, { text: 'B' }],
          },
          {
            type: 'SINGLE_CHOICE',
            text: 'Optional choice',
            required: false,
            options: [{ text: 'X' }, { text: 'Y' }],
          },
          {
            type: 'RATING',
            text: 'Optional rating',
            required: false,
          },
        ],
      });

      const [qReq, qOptChoice, qOptRating] = survey.questions;

      await createResponse(survey.id, resp1.id, [
        { questionId: qReq.id, optionId: qReq.options[0].id },
        { questionId: qOptChoice.id, optionId: qOptChoice.options[0].id },
      ]);
      await createResponse(survey.id, resp2.id, [
        { questionId: qReq.id, optionId: qReq.options[1].id },
      ]);

      const ownerToken = await loginAs(owner1.email);
      const res = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('CLOSED');
      expect(res.body.data.totalResponses).toBe(2);
      expect(res.body.data.questions[1]).toMatchObject({
        questionId: qOptChoice.id,
        answered: 1,
        options: [
          { text: 'X', count: 1, percent: 100 },
          { text: 'Y', count: 0, percent: 0 },
        ],
      });
      expect(res.body.data.questions[2]).toMatchObject({
        questionId: qOptRating.id,
        answered: 0,
        mean: null,
        distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
      });
    });

    it('rejects summary requests for own DRAFT survey with 409 SURVEY_NOT_PUBLISHED', async () => {
      const owner1 = await createUser({
        email: 'owner-draft@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });

      const draft = await createSurveyWithQuestions(owner1.id, {
        title: 'Seed: Workshop Feedback',
        status: 'DRAFT',
        questions: [{ type: 'RATING', text: 'Rate the workshop', required: true }],
      });

      const ownerToken = await loginAs(owner1.email);
      const res = await request(app)
        .get(`/api/v1/surveys/${draft.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(res.status).toBe(409);
      expect(res.body.data).toBeUndefined();
      expect(res.body.error.code).toBe('SURVEY_NOT_PUBLISHED');
      expect(res.body.error.requestId).toBeTruthy();
      expect(res.headers['x-request-id']).toBe(res.body.error.requestId);
    });
  });

  describe('TEST-F04-03: other owner isolation (AC-F04-03, BR-05)', () => {
    it('returns identical 404 NOT_FOUND for another owner survey, random UUID, and non-UUID', async () => {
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
      const resp1 = await createUser({
        email: 'resp1@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });

      const pubSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Confidential Owner1 Published',
        status: 'PUBLISHED',
        questions: [{ type: 'RATING', text: 'Secret Owner1 Question' }],
      });
      const draftSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Confidential Owner1 Draft',
        status: 'DRAFT',
        questions: [{ type: 'RATING', text: 'Secret Draft Question' }],
      });

      await createResponse(pubSurvey.id, resp1.id, [
        { questionId: pubSurvey.questions[0].id, ratingValue: 5 },
      ]);

      const owner2Token = await loginAs(owner2.email);
      const missingUuid = crypto.randomUUID();

      const otherPubRes = await request(app)
        .get(`/api/v1/surveys/${pubSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner2Token}`);
      const otherDraftRes = await request(app)
        .get(`/api/v1/surveys/${draftSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner2Token}`);
      const missingRes = await request(app)
        .get(`/api/v1/surveys/${missingUuid}/summary`)
        .set('Authorization', `Bearer ${owner2Token}`);
      const invalidRes = await request(app)
        .get('/api/v1/surveys/not-a-uuid/summary')
        .set('Authorization', `Bearer ${owner2Token}`);

      for (const res of [otherPubRes, otherDraftRes, missingRes, invalidRes]) {
        expect(res.status).toBe(404);
        expect(res.body.data).toBeUndefined();
        expect(res.body.error.code).toBe('NOT_FOUND');
        expect(res.body.error.requestId).toBeTruthy();
        expect(res.headers['x-request-id']).toBe(res.body.error.requestId);
        expect(JSON.stringify(res.body)).not.toContain('Confidential Owner1');
        expect(JSON.stringify(res.body)).not.toContain('Secret Owner1 Question');
        expect(JSON.stringify(res.body)).not.toContain(owner1.id);
      }

      expect(stripRequestId(otherPubRes.body)).toEqual(stripRequestId(missingRes.body));
      expect(stripRequestId(otherDraftRes.body)).toEqual(stripRequestId(missingRes.body));
      expect(stripRequestId(invalidRes.body)).toEqual(stripRequestId(missingRes.body));
    });
  });

  describe('TEST-F04-04: wrong role denied (AC-F04-04, BR-07, BR-08)', () => {
    it('returns 403 FORBIDDEN for respondent who answered, respondent who did not answer, and admin', async () => {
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
      const resp3 = await createUser({
        email: 'resp3@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const admin1 = await createUser({
        email: 'admin1@example.edu',
        password: 'Password123!',
        role: 'ADMIN',
      });

      const survey = await createSurveyWithQuestions(owner1.id, {
        title: 'Restricted Summary Survey',
        status: 'PUBLISHED',
        questions: [{ type: 'RATING', text: 'Rate course' }],
      });

      await createResponse(survey.id, resp1.id, [
        { questionId: survey.questions[0].id, ratingValue: 4 },
      ]);

      const resp1Token = await loginAs(resp1.email);
      const resp3Token = await loginAs(resp3.email);
      const adminToken = await loginAs(admin1.email);

      for (const token of [resp1Token, resp3Token, adminToken]) {
        const res = await request(app)
          .get(`/api/v1/surveys/${survey.id}/summary`)
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(403);
        expect(res.body.data).toBeUndefined();
        expect(res.body.error.code).toBe('FORBIDDEN');
        expect(res.body.error.requestId).toBeTruthy();
        expect(JSON.stringify(res.body)).not.toContain('Restricted Summary Survey');
        expect(JSON.stringify(res.body)).not.toContain('Rate course');
      }
    });
  });

  describe('TEST-F04-05: summary includes maxResponses and preserves accurate aggregates after quota auto-closure (AC-F04-05, FR-04, BR-05, BR-07, CHG-14)', () => {
    it('returns maxResponses and accurate aggregates after auto-closure while preserving 403/404 guards', async () => {
      const owner1 = await createUser({
        email: 'owner1-quota-sum@example.edu',
        displayName: 'Owner One',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const owner2 = await createUser({
        email: 'owner2-quota-sum@example.edu',
        displayName: 'Owner Two',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1-quota-sum@example.edu',
        displayName: 'Respondent One',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2-quota-sum@example.edu',
        displayName: 'Respondent Two',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const admin1 = await createUser({
        email: 'admin1-quota-sum@example.edu',
        displayName: 'Admin One',
        password: 'Password123!',
        role: 'ADMIN',
      });

      const owner1Token = await loginAs(owner1.email);
      const owner2Token = await loginAs(owner2.email);
      const resp1Token = await loginAs(resp1.email);
      const resp2Token = await loginAs(resp2.email);
      const adminToken = await loginAs(admin1.email);

      const createCapped = await request(app)
        .post('/api/v1/surveys')
        .set('Authorization', `Bearer ${owner1Token}`)
        .send({
          title: 'Quota Auto-Closed Summary Survey',
          maxResponses: 2,
          questions: [
            {
              type: 'SINGLE_CHOICE',
              text: 'How was the lab workload?',
              required: true,
              options: [
                { text: 'Too light' },
                { text: 'About right' },
                { text: 'Too heavy' },
              ],
            },
            {
              type: 'RATING',
              text: 'Rate the course overall',
              required: true,
            },
          ],
        });
      expect(createCapped.status).toBe(201);
      const cappedSurvey = createCapped.body.data;
      const q1 = cappedSurvey.questions[0];
      const q2 = cappedSurvey.questions[1];
      const [optLight, optRight, optHeavy] = q1.options;

      const pubCapped = await request(app)
        .post(`/api/v1/surveys/${cappedSurvey.id}/publish`)
        .set('Authorization', `Bearer ${owner1Token}`)
        .send({});
      expect(pubCapped.status).toBe(200);

      // Submit 2 responses via API to auto-close
      const sub1 = await request(app)
        .post(`/api/v1/surveys/${cappedSurvey.id}/responses`)
        .set('Authorization', `Bearer ${resp1Token}`)
        .send({
          answers: [
            { questionId: q1.id, optionIds: [optRight.id] },
            { questionId: q2.id, rating: 4 },
          ],
        });
      expect(sub1.status).toBe(201);

      const sub2 = await request(app)
        .post(`/api/v1/surveys/${cappedSurvey.id}/responses`)
        .set('Authorization', `Bearer ${resp2Token}`)
        .send({
          answers: [
            { questionId: q1.id, optionIds: [optHeavy.id] },
            { questionId: q2.id, rating: 5 },
          ],
        });
      expect(sub2.status).toBe(201);

      const summaryRes = await request(app)
        .get(`/api/v1/surveys/${cappedSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner1Token}`);

      const dayCountsMap = new Map<string, number>();
      for (const ts of [sub1.body.data.submittedAt, sub2.body.data.submittedAt]) {
        const day = calendarDay(new Date(ts));
        dayCountsMap.set(day, (dayCountsMap.get(day) ?? 0) + 1);
      }
      const expectedQuotaDailyCounts = Array.from(dayCountsMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, count]) => ({ day, count }));

      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.data).toEqual({
        surveyId: cappedSurvey.id,
        title: 'Quota Auto-Closed Summary Survey',
        status: 'CLOSED',
        mode: 'IDENTIFIED',
        totalResponses: 2,
        maxResponses: 2,
        suppressed: false,
        suppressionReason: null,
        countsOnly: false,
        dailyCounts: expectedQuotaDailyCounts,
        questions: [
          {
            questionId: q1.id,
            position: 1,
            text: 'How was the lab workload?',
            type: 'SINGLE_CHOICE',
            answered: 2,
            options: [
              { optionId: optLight.id, text: 'Too light', count: 0, percent: 0 },
              { optionId: optRight.id, text: 'About right', count: 1, percent: 50 },
              { optionId: optHeavy.id, text: 'Too heavy', count: 1, percent: 50 },
            ],
          },
          {
            questionId: q2.id,
            position: 2,
            text: 'Rate the course overall',
            type: 'RATING',
            answered: 2,
            mean: 4.5,
            distribution: { '1': 0, '2': 0, '3': 0, '4': 1, '5': 1 },
          },
        ],
      });

      const serialized = JSON.stringify(summaryRes.body);
      for (const sensitive of [
        resp1.id,
        resp2.id,
        resp1.displayName,
        resp2.displayName,
        resp1.email,
        resp2.email,
        owner1.id,
      ]) {
        expect(serialized).not.toContain(sensitive);
      }

      // Unlimited survey returns maxResponses: null
      const createUnlim = await request(app)
        .post('/api/v1/surveys')
        .set('Authorization', `Bearer ${owner1Token}`)
        .send({
          title: 'Unlimited Summary Survey',
          questions: [{ type: 'RATING', text: 'Rate unlimited', required: true }],
        });
      expect(createUnlim.status).toBe(201);
      const unlimId = createUnlim.body.data.id as string;

      await request(app)
        .post(`/api/v1/surveys/${unlimId}/publish`)
        .set('Authorization', `Bearer ${owner1Token}`)
        .send({});

      const unlimSummaryRes = await request(app)
        .get(`/api/v1/surveys/${unlimId}/summary`)
        .set('Authorization', `Bearer ${owner1Token}`);
      expect(unlimSummaryRes.status).toBe(200);
      expect(unlimSummaryRes.body.data.maxResponses).toBeNull();

      // Access guards: owner2 -> 404 NOT_FOUND; resp1 and admin1 -> 403 FORBIDDEN
      const otherOwnerRes = await request(app)
        .get(`/api/v1/surveys/${cappedSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner2Token}`);
      expect(otherOwnerRes.status).toBe(404);
      expect(otherOwnerRes.body.error.code).toBe('NOT_FOUND');
      expect(JSON.stringify(otherOwnerRes.body)).not.toContain('Quota Auto-Closed Summary Survey');

      for (const token of [resp1Token, adminToken]) {
        const forbiddenRes = await request(app)
          .get(`/api/v1/surveys/${cappedSurvey.id}/summary`)
          .set('Authorization', `Bearer ${token}`);
        expect(forbiddenRes.status).toBe(403);
        expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');
        expect(forbiddenRes.body.data).toBeUndefined();
      }
    });
  });

  describe('TEST-F06-05: Extended Question Summary Aggregation (AC-F06-05, FR-16, FR-04, BR-10, BR-11, BR-14)', () => {
    async function seedExtendedDirectResponse(params: {
      surveyId: string;
      mode: 'IDENTIFIED' | 'ANONYMOUS';
      respondentId: string;
      selectionsByQuestion?: Array<{ questionId: string; optionIds: string[] }>;
      ratingsByQuestion?: Array<{ questionId: string; ratingValue: number }>;
      textsByQuestion?: Array<{ questionId: string; textValue: string }>;
    }) {
      const now = new Date();
      const dayDate = new Date(`${calendarDay(now)}T00:00:00.000Z`);
      await prisma.$transaction(async (tx) => {
        await tx.participation.create({
          data: {
            surveyId: params.surveyId,
            respondentId: params.respondentId,
            participatedDay: dayDate,
          },
        });
        const resp = await tx.response.create({
          data: {
            surveyId: params.surveyId,
            mode: params.mode,
            respondentId: params.mode === 'IDENTIFIED' ? params.respondentId : null,
            submittedDay: dayDate,
            submittedAt: params.mode === 'IDENTIFIED' ? now : null,
          },
        });

        for (const item of params.selectionsByQuestion ?? []) {
          const ans = await tx.answer.create({
            data: { responseId: resp.id, questionId: item.questionId },
          });
          for (const optId of item.optionIds) {
            await tx.answerSelection.create({
              data: { answerId: ans.id, optionId: optId },
            });
          }
        }
        for (const item of params.ratingsByQuestion ?? []) {
          await tx.answer.create({
            data: {
              responseId: resp.id,
              questionId: item.questionId,
              ratingValue: item.ratingValue,
            },
          });
        }
        for (const item of params.textsByQuestion ?? []) {
          await tx.answer.create({
            data: {
              responseId: resp.id,
              questionId: item.questionId,
              textValue: item.textValue,
            },
          });
        }
      });
    }

    it('computes MULTIPLE_CHOICE percentages (>100% and null when 0) and FREE_TEXT unlinked answers without PII on IDENTIFIED survey', async () => {
      const owner1 = await createUser({
        email: 'owner1-f06-05@example.edu',
        displayName: 'Owner F06',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const respondents = await Promise.all(
        [1, 2, 3].map((idx) =>
          createUser({
            email: `resp${idx}-f06-05@example.edu`,
            displayName: `Ident Resp ${idx}`,
            password: 'Password123!',
            role: 'RESPONDENT',
          })
        )
      );

      const survey = await createSurvey(owner1.id, {
        title: 'Extended Identified Summary',
        status: 'PUBLISHED',
        mode: 'IDENTIFIED',
      });
      const q0Rat = await createQuestion(survey.id, {
        position: 1,
        type: 'RATING',
        text: 'Overall score',
        required: true,
      });
      const q1Mc = await createQuestion(survey.id, {
        position: 2,
        type: 'MULTIPLE_CHOICE',
        text: 'Which labs helped most?',
        required: false,
      });
      const o1 = await createOption(q1Mc.id, { position: 1, text: 'Lab 5' });
      const o2 = await createOption(q1Mc.id, { position: 2, text: 'Lab 6' });
      const q2McEmpty = await createQuestion(survey.id, {
        position: 3,
        type: 'MULTIPLE_CHOICE',
        text: 'Unanswered multi',
        required: false,
      });
      const oEmpty1 = await createOption(q2McEmpty.id, { position: 1, text: 'Unused A' });
      const oEmpty2 = await createOption(q2McEmpty.id, { position: 2, text: 'Unused B' });
      const q3Ft = await createQuestion(survey.id, {
        position: 4,
        type: 'FREE_TEXT',
        text: 'Any additional comments?',
        required: false,
      });

      // resp1: Q1=[o1, o2], Q3="Zebra"
      await seedExtendedDirectResponse({
        surveyId: survey.id,
        mode: 'IDENTIFIED',
        respondentId: respondents[0].id,
        ratingsByQuestion: [{ questionId: q0Rat.id, ratingValue: 5 }],
        selectionsByQuestion: [{ questionId: q1Mc.id, optionIds: [o1.id, o2.id] }],
        textsByQuestion: [{ questionId: q3Ft.id, textValue: 'Zebra' }],
      });
      // resp2: Q1=[o1], Q3="Apple"
      await seedExtendedDirectResponse({
        surveyId: survey.id,
        mode: 'IDENTIFIED',
        respondentId: respondents[1].id,
        ratingsByQuestion: [{ questionId: q0Rat.id, ratingValue: 4 }],
        selectionsByQuestion: [{ questionId: q1Mc.id, optionIds: [o1.id] }],
        textsByQuestion: [{ questionId: q3Ft.id, textValue: 'Apple' }],
      });
      // resp3: skips optional Q1, Q2, Q3
      await seedExtendedDirectResponse({
        surveyId: survey.id,
        mode: 'IDENTIFIED',
        respondentId: respondents[2].id,
        ratingsByQuestion: [{ questionId: q0Rat.id, ratingValue: 3 }],
      });

      const ownerToken = await loginAs(owner1.email);
      const res = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.totalResponses).toBe(3);
      expect(res.body.data.questions).toHaveLength(4);

      expect(res.body.data.questions[1]).toEqual({
        questionId: q1Mc.id,
        position: 2,
        text: 'Which labs helped most?',
        type: 'MULTIPLE_CHOICE',
        answered: 2,
        options: [
          { optionId: o1.id, text: 'Lab 5', count: 2, percent: 100 },
          { optionId: o2.id, text: 'Lab 6', count: 1, percent: 50 },
        ],
      });

      expect(res.body.data.questions[2]).toEqual({
        questionId: q2McEmpty.id,
        position: 3,
        text: 'Unanswered multi',
        type: 'MULTIPLE_CHOICE',
        answered: 0,
        options: [
          { optionId: oEmpty1.id, text: 'Unused A', count: 0, percent: null },
          { optionId: oEmpty2.id, text: 'Unused B', count: 0, percent: null },
        ],
      });

      const ftQuestion = res.body.data.questions[3];
      expect(ftQuestion).toMatchObject({
        questionId: q3Ft.id,
        position: 4,
        text: 'Any additional comments?',
        type: 'FREE_TEXT',
        answered: 2,
      });
      expect(ftQuestion.answers).toHaveLength(2);
      expect(ftQuestion.answers).toEqual(expect.arrayContaining(['Apple', 'Zebra']));

      const serialized = JSON.stringify(res.body);
      for (const r of respondents) {
        expect(serialized).not.toContain(r.id);
        expect(serialized).not.toContain(r.displayName);
        expect(serialized).not.toContain(r.email);
      }
    });

    it('suppresses ANONYMOUS free-text while open or <5 responses, and returns strictly alphabetical answers after close (>=5)', async () => {
      const owner1 = await createUser({
        email: 'owner1-f06-05-anon@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const respondents = await Promise.all(
        [1, 2, 3, 4, 5].map((idx) =>
          createUser({
            email: `resp${idx}-f06-05-anon@example.edu`,
            displayName: `Anon Hidden ${idx}`,
            password: 'Password123!',
            role: 'RESPONDENT',
          })
        )
      );
      const ownerToken = await loginAs(owner1.email);

      // 1. Open ANONYMOUS survey with 5 responses -> SURVEY_OPEN (questions: [], zero text leakage)
      const anonOpen = await createSurvey(owner1.id, {
        title: 'Anonymous Extended Survey',
        status: 'PUBLISHED',
        mode: 'ANONYMOUS',
      });
      const qMc = await createQuestion(anonOpen.id, {
        position: 1,
        type: 'MULTIPLE_CHOICE',
        text: 'Topics',
        required: true,
      });
      const o1 = await createOption(qMc.id, { position: 1, text: 'TDD' });
      const o2 = await createOption(qMc.id, { position: 2, text: 'SQL' });
      const qFt = await createQuestion(anonOpen.id, {
        position: 2,
        type: 'FREE_TEXT',
        text: 'Free comments',
        required: true,
      });

      const nonAlphaTexts = ['Zebra', 'Mango', 'Apple', 'Cherry', 'Banana'];
      for (let i = 0; i < 5; i++) {
        await seedExtendedDirectResponse({
          surveyId: anonOpen.id,
          mode: 'ANONYMOUS',
          respondentId: respondents[i].id,
          selectionsByQuestion: [
            { questionId: qMc.id, optionIds: i < 3 ? [o1.id, o2.id] : [o1.id] },
          ],
          textsByQuestion: [{ questionId: qFt.id, textValue: nonAlphaTexts[i] }],
        });
      }

      const openRes = await request(app)
        .get(`/api/v1/surveys/${anonOpen.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(openRes.status).toBe(200);
      expect(openRes.body.data).toMatchObject({
        status: 'PUBLISHED',
        mode: 'ANONYMOUS',
        totalResponses: 5,
        suppressed: true,
        suppressionReason: 'SURVEY_OPEN',
        questions: [],
      });
      for (const t of nonAlphaTexts) {
        expect(JSON.stringify(openRes.body)).not.toContain(t);
      }

      // 2. Closed ANONYMOUS survey with 4 responses (< 5) -> BELOW_THRESHOLD
      const anonSmall = await createSurvey(owner1.id, {
        title: 'Anonymous Small Group Extended',
        status: 'CLOSED',
        mode: 'ANONYMOUS',
      });
      const qSmallFt = await createQuestion(anonSmall.id, {
        position: 1,
        type: 'FREE_TEXT',
        text: 'Secret comment',
        required: true,
      });
      for (let i = 0; i < 4; i++) {
        await seedExtendedDirectResponse({
          surveyId: anonSmall.id,
          mode: 'ANONYMOUS',
          respondentId: respondents[i].id,
          textsByQuestion: [{ questionId: qSmallFt.id, textValue: `Secret-${i}` }],
        });
      }
      const smallRes = await request(app)
        .get(`/api/v1/surveys/${anonSmall.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(smallRes.status).toBe(200);
      expect(smallRes.body.data).toMatchObject({
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 4,
        suppressed: true,
        suppressionReason: 'BELOW_THRESHOLD',
        questions: [],
      });
      expect(JSON.stringify(smallRes.body)).not.toContain('Secret-0');

      // 3. Close 5-response ANONYMOUS survey -> released with alphabetical FREE_TEXT answers & >100% MULTIPLE_CHOICE
      const closeRes = await request(app)
        .post(`/api/v1/surveys/${anonOpen.id}/close`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({});
      expect(closeRes.status).toBe(200);

      const closedRes = await request(app)
        .get(`/api/v1/surveys/${anonOpen.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(closedRes.status).toBe(200);
      expect(closedRes.body.data).toMatchObject({
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 5,
        suppressed: false,
        suppressionReason: null,
      });
      expect(closedRes.body.data.questions).toEqual([
        {
          questionId: qMc.id,
          position: 1,
          text: 'Topics',
          type: 'MULTIPLE_CHOICE',
          answered: 5,
          options: [
            { optionId: o1.id, text: 'TDD', count: 5, percent: 100 },
            { optionId: o2.id, text: 'SQL', count: 3, percent: 60 },
          ],
        },
        {
          questionId: qFt.id,
          position: 2,
          text: 'Free comments',
          type: 'FREE_TEXT',
          answered: 5,
          answers: ['Apple', 'Banana', 'Cherry', 'Mango', 'Zebra'],
        },
      ]);

      const serializedClosed = JSON.stringify(closedRes.body);
      for (const r of respondents) {
        expect(serializedClosed).not.toContain(r.id);
        expect(serializedClosed).not.toContain(r.displayName);
        expect(serializedClosed).not.toContain(r.email);
      }
    });
  });
});
