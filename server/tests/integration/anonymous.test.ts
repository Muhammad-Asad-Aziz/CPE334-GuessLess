import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { logger } from '../../src/lib/logger';
import { calendarDay } from '../../src/domain/calendarDay';
import { clearDatabase } from '../helpers/db';
import {
  createUser,
  createSurveyWithQuestions,
  createResponse,
  type FactoryAnswerInput,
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

async function seedAnonymousResponse(
  surveyId: string,
  respondentId: string,
  answers: FactoryAnswerInput[] = [],
  now: Date = new Date()
) {
  const dayDate = new Date(`${calendarDay(now)}T00:00:00.000Z`);

  return prisma.$transaction(async (tx) => {
    const participation = await tx.participation.create({
      data: {
        surveyId,
        respondentId,
        participatedDay: dayDate,
      },
    });

    const response = await tx.response.create({
      data: {
        surveyId,
        mode: 'ANONYMOUS',
        respondentId: null,
        submittedDay: dayDate,
        submittedAt: null,
        answers:
          answers.length > 0
            ? {
                create: answers.map((ans) => ({
                  questionId: ans.questionId,
                  ratingValue: ans.ratingValue ?? null,
                  selections: ans.optionId
                    ? { create: [{ optionId: ans.optionId }] }
                    : undefined,
                })),
              }
            : undefined,
      },
    });

    return { participation, response };
  });
}

describe('F-07 Privacy-by-Design Anonymous Survey Mode Integration Tests', () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  describe('TEST-F07-01: Create & publish ANONYMOUS survey (AC-F07-01, FR-17, FR-01)', () => {
    it('allows owner to create ANONYMOUS survey (unlimited and capped), publish it, and expose mode to respondents', async () => {
      const owner1 = await createUser({
        email: 'owner1-f07-01@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1-f07-01@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const ownerToken = await loginAs(owner1.email);
      const respToken = await loginAs(resp1.email);

      const createUnlimRes = await request(app)
        .post('/api/v1/surveys')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          title: 'Anonymous Course Feedback',
          description: 'End-of-term anonymous survey',
          mode: 'ANONYMOUS',
          questions: [
            {
              type: 'SINGLE_CHOICE',
              text: 'Course pace?',
              required: true,
              options: [{ text: 'Too slow' }, { text: 'Just right' }],
            },
            {
              type: 'RATING',
              text: 'Overall satisfaction',
              required: true,
            },
          ],
        });

      expect(createUnlimRes.status).toBe(201);
      expect(createUnlimRes.body.data.mode).toBe('ANONYMOUS');
      expect(createUnlimRes.body.data.maxResponses).toBeNull();
      expect(createUnlimRes.body.data.status).toBe('DRAFT');

      const surveyId = createUnlimRes.body.data.id as string;

      const createCappedRes = await request(app)
        .post('/api/v1/surveys')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          title: 'Capped Anonymous Survey',
          mode: 'ANONYMOUS',
          maxResponses: 5,
          questions: [{ type: 'RATING', text: 'Rate session', required: true }],
        });

      expect(createCappedRes.status).toBe(201);
      expect(createCappedRes.body.data.mode).toBe('ANONYMOUS');
      expect(createCappedRes.body.data.maxResponses).toBe(5);

      const listRes = await request(app)
        .get('/api/v1/surveys')
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(listRes.status).toBe(200);
      const listEntry = listRes.body.data.find((s: any) => s.id === surveyId);
      expect(listEntry?.mode).toBe('ANONYMOUS');

      const detailRes = await request(app)
        .get(`/api/v1/surveys/${surveyId}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.data.mode).toBe('ANONYMOUS');

      const pubRes = await request(app)
        .post(`/api/v1/surveys/${surveyId}/publish`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({});
      expect(pubRes.status).toBe(200);
      expect(pubRes.body.data.mode).toBe('ANONYMOUS');
      expect(pubRes.body.data.status).toBe('PUBLISHED');

      const availListRes = await request(app)
        .get('/api/v1/available-surveys')
        .set('Authorization', `Bearer ${respToken}`);
      expect(availListRes.status).toBe(200);
      const availItem = availListRes.body.data.find((s: any) => s.id === surveyId);
      expect(availItem).toBeDefined();
      expect(availItem.mode).toBe('ANONYMOUS');

      const formRes = await request(app)
        .get(`/api/v1/available-surveys/${surveyId}`)
        .set('Authorization', `Bearer ${respToken}`);
      expect(formRes.status).toBe(200);
      expect(formRes.body.data.mode).toBe('ANONYMOUS');
    });
  });

  describe('TEST-F07-02 (TDD): Unlinked anonymous persistence, DB constraint, & safe logging (AC-F07-02, FR-17, BR-10)', () => {
    it('stores unlinked Response (null respondentId & submittedAt, Bangkok day), separate Participation, enforces check constraint, and logs safely', async () => {
      const owner1 = await createUser({
        email: 'owner1-f07-02@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1-f07-02@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const respToken = await loginAs(resp1.email);

      const anonSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Anonymous Feedback',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        questions: [
          {
            type: 'SINGLE_CHOICE',
            text: 'Did it help?',
            required: true,
            options: [{ text: 'Yes' }, { text: 'No' }],
          },
          {
            type: 'RATING',
            text: 'Rate overall',
            required: true,
          },
        ],
      });

      const q1 = anonSurvey.questions[0];
      const q2 = anonSurvey.questions[1];
      const optYes = q1.options[0];

      const infoSpy = vi.spyOn(logger, 'info');
      try {
        const beforeDay = calendarDay(new Date());
        const submitRes = await request(app)
          .post(`/api/v1/surveys/${anonSurvey.id}/responses`)
          .set('Authorization', `Bearer ${respToken}`)
          .send({
            answers: [
              { questionId: q1.id, optionIds: [optYes.id] },
              { questionId: q2.id, rating: 5 },
            ],
          });
        const afterDay = calendarDay(new Date());
        const allowedDays = new Set([beforeDay, afterDay]);

        expect(submitRes.status).toBe(201);
        expect(submitRes.body.data).toEqual({
          surveyId: anonSurvey.id,
          submitted: true,
        });
        expect('responseId' in submitRes.body.data).toBe(false);
        expect('submittedAt' in submitRes.body.data).toBe(false);

        const participations = await prisma.participation.findMany({
          where: { surveyId: anonSurvey.id },
        });
        expect(participations).toHaveLength(1);
        const participation = participations[0];
        expect(participation.respondentId).toBe(resp1.id);
        expect(allowedDays.has(calendarDay(participation.participatedDay))).toBe(true);

        const responses = await prisma.response.findMany({
          where: { surveyId: anonSurvey.id },
          include: {
            answers: {
              include: { selections: true },
            },
          },
        });
        expect(responses).toHaveLength(1);
        const storedResponse = responses[0];
        expect(storedResponse.mode).toBe('ANONYMOUS');
        expect(storedResponse.respondentId).toBeNull();
        expect(storedResponse.submittedAt).toBeNull();
        expect(allowedDays.has(calendarDay(storedResponse.submittedDay))).toBe(true);
        expect(storedResponse.answers).toHaveLength(2);

        const choiceAnswer = storedResponse.answers.find((a) => a.questionId === q1.id);
        expect(choiceAnswer?.selections).toHaveLength(1);
        expect(choiceAnswer?.selections[0].optionId).toBe(optYes.id);

        const ratingAnswer = storedResponse.answers.find((a) => a.questionId === q2.id);
        expect(ratingAnswer?.ratingValue).toBe(5);

        // Raw DB check constraint response_identity_by_mode_chk rejects non-null respondentId or submittedAt
        await expect(
          prisma.$executeRaw`
            INSERT INTO "Response" ("id", "surveyId", "mode", "respondentId", "submittedDay", "submittedAt")
            VALUES (${crypto.randomUUID()}::uuid, ${anonSurvey.id}::uuid, 'ANONYMOUS'::"ResponseMode", ${resp1.id}::uuid, CURRENT_DATE, NULL)
          `
        ).rejects.toThrow();

        await expect(
          prisma.$executeRaw`
            INSERT INTO "Response" ("id", "surveyId", "mode", "respondentId", "submittedDay", "submittedAt")
            VALUES (${crypto.randomUUID()}::uuid, ${anonSurvey.id}::uuid, 'ANONYMOUS'::"ResponseMode", NULL, CURRENT_DATE, NOW())
          `
        ).rejects.toThrow();

        // Privacy-safe logging check (SDS 4.6 item 7): userId, route, status only; no answer payload or record IDs
        const anonLogCalls = infoSpy.mock.calls.filter(([arg]) => {
          return (
            arg &&
            typeof arg === 'object' &&
            (arg as Record<string, unknown>).userId === resp1.id &&
            (arg as Record<string, unknown>).status === 201
          );
        });
        expect(anonLogCalls.length).toBeGreaterThanOrEqual(1);

        const serializedLogs = JSON.stringify(infoSpy.mock.calls);
        expect(serializedLogs).toContain('/api/v1/surveys/:id/responses');
        expect(serializedLogs).not.toContain(optYes.id);
        expect(serializedLogs).not.toContain(storedResponse.id);
        expect(serializedLogs).not.toContain(participation.id);
      } finally {
        infoSpy.mockRestore();
      }
    });
  });

  describe('TEST-F07-03: Sequential & parallel duplicate anonymous submissions (AC-F07-03, BR-01, NFR-06)', () => {
    it('rejects sequential second submission and 19/20 parallel submissions with 409 DUPLICATE_RESPONSE', async () => {
      const owner1 = await createUser({
        email: 'owner1-f07-03@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1-f07-03@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2-f07-03@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp1Token = await loginAs(resp1.email);
      const resp2Token = await loginAs(resp2.email);

      const anonSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Concurrent Anonymous Survey',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        questions: [{ type: 'RATING', text: 'Rate fairness', required: true }],
      });
      const q1 = anonSurvey.questions[0];

      // Sequential double submit by resp1
      const firstRes = await request(app)
        .post(`/api/v1/surveys/${anonSurvey.id}/responses`)
        .set('Authorization', `Bearer ${resp1Token}`)
        .send({ answers: [{ questionId: q1.id, rating: 4 }] });
      expect(firstRes.status).toBe(201);
      expect(firstRes.body.data).toEqual({ surveyId: anonSurvey.id, submitted: true });

      const secondRes = await request(app)
        .post(`/api/v1/surveys/${anonSurvey.id}/responses`)
        .set('Authorization', `Bearer ${resp1Token}`)
        .send({ answers: [{ questionId: q1.id, rating: 4 }] });
      expect(secondRes.status).toBe(409);
      expect(secondRes.body.error.code).toBe('DUPLICATE_RESPONSE');

      // 20 parallel submits by resp2
      const parallelResponses = await Promise.all(
        Array.from({ length: 20 }, () =>
          request(app)
            .post(`/api/v1/surveys/${anonSurvey.id}/responses`)
            .set('Authorization', `Bearer ${resp2Token}`)
            .send({ answers: [{ questionId: q1.id, rating: 5 }] })
        )
      );

      const created = parallelResponses.filter((r) => r.status === 201);
      const duplicates = parallelResponses.filter(
        (r) => r.status === 409 && r.body.error?.code === 'DUPLICATE_RESPONSE'
      );
      expect(created).toHaveLength(1);
      expect(created[0].body.data).toEqual({ surveyId: anonSurvey.id, submitted: true });
      expect(duplicates).toHaveLength(19);

      expect(
        await prisma.participation.count({
          where: { surveyId: anonSurvey.id, respondentId: resp1.id },
        })
      ).toBe(1);
      expect(
        await prisma.participation.count({
          where: { surveyId: anonSurvey.id, respondentId: resp2.id },
        })
      ).toBe(1);
      expect(
        await prisma.response.count({
          where: { surveyId: anonSurvey.id, mode: 'ANONYMOUS', respondentId: null },
        })
      ).toBe(2);
    });
  });

  describe('TEST-F07-04: Respondent history & direct lookup for ANONYMOUS surveys (AC-F07-04, FR-09, BR-10)', () => {
    it('returns participation day only (answersAvailable: false) on my-responses/my-response and 404 on GET /responses/:id', async () => {
      const owner1 = await createUser({
        email: 'owner1-f07-04@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1-f07-04@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2-f07-04@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp1Token = await loginAs(resp1.email);
      const resp2Token = await loginAs(resp2.email);

      const anonSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Anonymous Course Feedback',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        questions: [{ type: 'RATING', text: 'Rate anon', required: true }],
      });
      const identSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Identified Course Feedback',
        mode: 'IDENTIFIED',
        status: 'PUBLISHED',
        questions: [{ type: 'RATING', text: 'Rate ident', required: true }],
      });

      const { response: anonResponse } = await seedAnonymousResponse(anonSurvey.id, resp1.id, [
        { questionId: anonSurvey.questions[0].id, ratingValue: 5 },
      ]);
      const identResponse = await createResponse(identSurvey.id, resp1.id, [
        { questionId: identSurvey.questions[0].id, ratingValue: 4 },
      ]);

      // GET /my-responses lists both with mode-specific shapes
      const listRes = await request(app)
        .get('/api/v1/my-responses')
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(2);

      const anonItem = listRes.body.data.find((item: any) => item.surveyId === anonSurvey.id);
      expect(anonItem).toEqual({
        surveyId: anonSurvey.id,
        title: 'Anonymous Course Feedback',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        participated: true,
        participatedDay: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        answersAvailable: false,
      });
      expect('responseId' in anonItem).toBe(false);
      expect('submittedAt' in anonItem).toBe(false);

      const identItem = listRes.body.data.find((item: any) => item.surveyId === identSurvey.id);
      expect(identItem).toMatchObject({
        surveyId: identSurvey.id,
        title: 'Identified Course Feedback',
        mode: 'IDENTIFIED',
        status: 'PUBLISHED',
        participated: true,
        answersAvailable: true,
        responseId: identResponse.id,
      });
      expect(identItem.submittedAt).toBeTruthy();

      // GET /surveys/:id/my-response for anonymous survey returns participation day only (even after close)
      const myAnonRes = await request(app)
        .get(`/api/v1/surveys/${anonSurvey.id}/my-response`)
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(myAnonRes.status).toBe(200);
      expect(myAnonRes.body.data).toEqual({
        surveyId: anonSurvey.id,
        title: 'Anonymous Course Feedback',
        mode: 'ANONYMOUS',
        participated: true,
        participatedDay: anonItem.participatedDay,
        answersAvailable: false,
      });
      expect('answers' in myAnonRes.body.data).toBe(false);
      expect('responseId' in myAnonRes.body.data).toBe(false);
      expect('submittedAt' in myAnonRes.body.data).toBe(false);

      await prisma.survey.update({
        where: { id: anonSurvey.id },
        data: { status: 'CLOSED', closedAt: new Date() },
      });

      const myAnonClosedRes = await request(app)
        .get(`/api/v1/surveys/${anonSurvey.id}/my-response`)
        .set('Authorization', `Bearer ${resp1Token}`);
      expect(myAnonClosedRes.status).toBe(200);
      expect(myAnonClosedRes.body.data.answersAvailable).toBe(false);

      // Non-participating respondent gets 404 NOT_FOUND
      const nonParticipantRes = await request(app)
        .get(`/api/v1/surveys/${anonSurvey.id}/my-response`)
        .set('Authorization', `Bearer ${resp2Token}`);
      expect(nonParticipantRes.status).toBe(404);
      expect(nonParticipantRes.body.error.code).toBe('NOT_FOUND');

      // Direct GET /responses/:anonResponseId returns 404 identical to random UUID
      const anonByIdRes = await request(app)
        .get(`/api/v1/responses/${anonResponse.id}`)
        .set('Authorization', `Bearer ${resp1Token}`);
      const missingByIdRes = await request(app)
        .get(`/api/v1/responses/${crypto.randomUUID()}`)
        .set('Authorization', `Bearer ${resp1Token}`);

      expect(anonByIdRes.status).toBe(404);
      expect(anonByIdRes.body.error.code).toBe('NOT_FOUND');
      expect(missingByIdRes.status).toBe(404);
      expect(stripRequestId(anonByIdRes.body)).toEqual(stripRequestId(missingByIdRes.body));
    });
  });

  describe('TEST-F07-05 (TDD): Anonymous summary released only after close (AC-F07-05, BR-14, CHG-14)', () => {
    it('suppresses open ANONYMOUS summary even with >= 5 responses, then releases after manual close or past closeAt', async () => {
      const owner1 = await createUser({
        email: 'owner1-f07-05@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const owner2 = await createUser({
        email: 'owner2-f07-05@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const admin1 = await createUser({
        email: 'admin1-f07-05@example.edu',
        password: 'Password123!',
        role: 'ADMIN',
      });
      const respondents = await Promise.all(
        Array.from({ length: 6 }, (_, idx) =>
          createUser({
            email: `resp-f07-05-${idx}@example.edu`,
            displayName: `Anon Resp ${idx}`,
            password: 'Password123!',
            role: 'RESPONDENT',
          })
        )
      );

      const owner1Token = await loginAs(owner1.email);
      const owner2Token = await loginAs(owner2.email);
      const resp0Token = await loginAs(respondents[0].email);
      const adminToken = await loginAs(admin1.email);

      const draftSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Draft Anon Survey',
        mode: 'ANONYMOUS',
        status: 'DRAFT',
        questions: [{ type: 'RATING', text: 'Draft Q', required: true }],
      });
      const draftRes = await request(app)
        .get(`/api/v1/surveys/${draftSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner1Token}`);
      expect(draftRes.status).toBe(409);
      expect(draftRes.body.error.code).toBe('SURVEY_NOT_PUBLISHED');

      const openSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Open Anon >= 5 Survey',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        questions: [
          {
            type: 'SINGLE_CHOICE',
            text: 'Recommend?',
            required: true,
            options: [{ text: 'Yes' }, { text: 'No' }],
          },
          {
            type: 'RATING',
            text: 'Score',
            required: true,
          },
        ],
      });
      const [q1, q2] = openSurvey.questions;
      const [optYes, optNo] = q1.options;

      for (let i = 0; i < 6; i++) {
        await seedAnonymousResponse(openSurvey.id, respondents[i].id, [
          { questionId: q1.id, optionId: i < 4 ? optYes.id : optNo.id },
          { questionId: q2.id, ratingValue: i < 3 ? 4 : 5 },
        ]);
      }

      // While open with 6 responses (>= 5): SURVEY_OPEN & questions: []
      const openSummaryRes = await request(app)
        .get(`/api/v1/surveys/${openSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner1Token}`);
      expect(openSummaryRes.status).toBe(200);
      expect(openSummaryRes.body.data).toEqual({
        surveyId: openSurvey.id,
        title: 'Open Anon >= 5 Survey',
        status: 'PUBLISHED',
        mode: 'ANONYMOUS',
        totalResponses: 6,
        maxResponses: null,
        suppressed: true,
        suppressionReason: 'SURVEY_OPEN',
        countsOnly: false,
        dailyCounts: [],
        questions: [],
      });

      // RBAC / ownership guards still hold
      const otherOwnerRes = await request(app)
        .get(`/api/v1/surveys/${openSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner2Token}`);
      expect(otherOwnerRes.status).toBe(404);

      for (const token of [resp0Token, adminToken]) {
        const forbiddenRes = await request(app)
          .get(`/api/v1/surveys/${openSurvey.id}/summary`)
          .set('Authorization', `Bearer ${token}`);
        expect(forbiddenRes.status).toBe(403);
      }

      // Manual close releases full aggregates with zero respondent PII
      const closeRes = await request(app)
        .post(`/api/v1/surveys/${openSurvey.id}/close`)
        .set('Authorization', `Bearer ${owner1Token}`)
        .send({});
      expect(closeRes.status).toBe(200);

      const closedSummaryRes = await request(app)
        .get(`/api/v1/surveys/${openSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner1Token}`);
      expect(closedSummaryRes.status).toBe(200);
      expect(closedSummaryRes.body.data).toMatchObject({
        surveyId: openSurvey.id,
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 6,
        maxResponses: null,
        suppressed: false,
        suppressionReason: null,
      });
      expect(closedSummaryRes.body.data.questions).toHaveLength(2);
      expect(closedSummaryRes.body.data.questions[0].options).toEqual([
        { optionId: optYes.id, text: 'Yes', count: 4, percent: 66.7 },
        { optionId: optNo.id, text: 'No', count: 2, percent: 33.3 },
      ]);
      expect(closedSummaryRes.body.data.questions[1].mean).toBe(4.5);

      const serialized = JSON.stringify(closedSummaryRes.body);
      for (const r of respondents) {
        expect(serialized).not.toContain(r.id);
        expect(serialized).not.toContain(r.displayName);
        expect(serialized).not.toContain(r.email);
      }

      // Scheduled close (past closeAt) also releases results when >= 5 responses
      const scheduledSurvey = await createSurveyWithQuestions(owner1.id, {
        title: 'Scheduled Expired Anon Survey',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        closeAt: new Date(Date.now() - 60_000),
        questions: [{ type: 'RATING', text: 'Expired rate', required: true }],
      });
      for (let i = 0; i < 5; i++) {
        await seedAnonymousResponse(scheduledSurvey.id, respondents[i].id, [
          { questionId: scheduledSurvey.questions[0].id, ratingValue: 5 },
        ]);
      }

      const scheduledSummaryRes = await request(app)
        .get(`/api/v1/surveys/${scheduledSurvey.id}/summary`)
        .set('Authorization', `Bearer ${owner1Token}`);
      expect(scheduledSummaryRes.status).toBe(200);
      expect(scheduledSummaryRes.body.data.status).toBe('CLOSED');
      expect(scheduledSummaryRes.body.data.suppressed).toBe(false);
      expect(scheduledSummaryRes.body.data.suppressionReason).toBeNull();
      expect(scheduledSummaryRes.body.data.questions).toHaveLength(1);
      expect(scheduledSummaryRes.body.data.questions[0].mean).toBe(5);
    });

    it('transitions immediately from SURVEY_OPEN to released upon 5th submission when maxResponses = 5 (CHG-14)', async () => {
      const owner1 = await createUser({
        email: 'owner1-f07-05-quota@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const ownerToken = await loginAs(owner1.email);

      const respondents = await Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          createUser({
            email: `resp-f07-05-q-${idx}@example.edu`,
            password: 'Password123!',
            role: 'RESPONDENT',
          })
        )
      );
      const respTokens = await Promise.all(respondents.map((u) => loginAs(u.email)));

      const survey = await createSurveyWithQuestions(owner1.id, {
        title: 'Quota 5 Anon Survey',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        maxResponses: 5,
        questions: [{ type: 'RATING', text: 'Rate quota anon', required: true }],
      });
      const q1 = survey.questions[0];

      // Submit 4 responses -> still PUBLISHED & SURVEY_OPEN
      for (let i = 0; i < 4; i++) {
        const sub = await request(app)
          .post(`/api/v1/surveys/${survey.id}/responses`)
          .set('Authorization', `Bearer ${respTokens[i]}`)
          .send({ answers: [{ questionId: q1.id, rating: 4 }] });
        expect(sub.status).toBe(201);
      }

      const midSummary = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(midSummary.status).toBe(200);
      expect(midSummary.body.data).toMatchObject({
        status: 'PUBLISHED',
        mode: 'ANONYMOUS',
        totalResponses: 4,
        maxResponses: 5,
        suppressed: true,
        suppressionReason: 'SURVEY_OPEN',
        questions: [],
      });

      // 5th submission auto-closes survey & unlocks summary
      const fifthSub = await request(app)
        .post(`/api/v1/surveys/${survey.id}/responses`)
        .set('Authorization', `Bearer ${respTokens[4]}`)
        .send({ answers: [{ questionId: q1.id, rating: 5 }] });
      expect(fifthSub.status).toBe(201);

      const unlockedSummary = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(unlockedSummary.status).toBe(200);
      expect(unlockedSummary.body.data).toMatchObject({
        surveyId: survey.id,
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 5,
        maxResponses: 5,
        suppressed: false,
        suppressionReason: null,
      });
      expect(unlockedSummary.body.data.questions).toHaveLength(1);
      expect(unlockedSummary.body.data.questions[0].mean).toBe(4.2);
    });
  });

  describe('TEST-F07-06 (TDD): Small-group threshold boundaries after close (AC-F07-06, BR-11, CHG-14)', () => {
    it('suppresses closed ANONYMOUS surveys with 0 or 4 responses and quota-closed maxResponses = 3 (< 5), and releases at 5', async () => {
      const owner1 = await createUser({
        email: 'owner1-f07-06@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const ownerToken = await loginAs(owner1.email);

      const respondents = await Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          createUser({
            email: `resp-f07-06-${idx}@example.edu`,
            password: 'Password123!',
            role: 'RESPONDENT',
          })
        )
      );
      const respTokens = await Promise.all(respondents.map((u) => loginAs(u.email)));

      // 1. Closed with 0 responses -> BELOW_THRESHOLD
      const closedZero = await createSurveyWithQuestions(owner1.id, {
        title: 'Closed 0 Anon',
        mode: 'ANONYMOUS',
        status: 'CLOSED',
        questions: [{ type: 'RATING', text: 'Rate 0', required: true }],
      });
      const resZero = await request(app)
        .get(`/api/v1/surveys/${closedZero.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(resZero.status).toBe(200);
      expect(resZero.body.data).toMatchObject({
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 0,
        suppressed: true,
        suppressionReason: 'BELOW_THRESHOLD',
        questions: [],
      });

      // 2. Closed with 4 responses -> BELOW_THRESHOLD
      const closedFour = await createSurveyWithQuestions(owner1.id, {
        title: 'Closed 4 Anon',
        mode: 'ANONYMOUS',
        status: 'CLOSED',
        questions: [{ type: 'RATING', text: 'Rate 4', required: true }],
      });
      for (let i = 0; i < 4; i++) {
        await seedAnonymousResponse(closedFour.id, respondents[i].id, [
          { questionId: closedFour.questions[0].id, ratingValue: 4 },
        ]);
      }
      const resFour = await request(app)
        .get(`/api/v1/surveys/${closedFour.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(resFour.status).toBe(200);
      expect(resFour.body.data).toMatchObject({
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 4,
        suppressed: true,
        suppressionReason: 'BELOW_THRESHOLD',
        questions: [],
      });

      // 3. Quota auto-closed at maxResponses = 3 (< 5) -> BELOW_THRESHOLD
      const quotaThree = await createSurveyWithQuestions(owner1.id, {
        title: 'Quota 3 Anon',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        maxResponses: 3,
        questions: [{ type: 'RATING', text: 'Rate 3', required: true }],
      });
      for (let i = 0; i < 3; i++) {
        const sub = await request(app)
          .post(`/api/v1/surveys/${quotaThree.id}/responses`)
          .set('Authorization', `Bearer ${respTokens[i]}`)
          .send({ answers: [{ questionId: quotaThree.questions[0].id, rating: 5 }] });
        expect(sub.status).toBe(201);
      }
      const resQuotaThree = await request(app)
        .get(`/api/v1/surveys/${quotaThree.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(resQuotaThree.status).toBe(200);
      expect(resQuotaThree.body.data).toMatchObject({
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 3,
        maxResponses: 3,
        suppressed: true,
        suppressionReason: 'BELOW_THRESHOLD',
        questions: [],
      });

      // 4. Closed with 5 responses -> released
      const closedFive = await createSurveyWithQuestions(owner1.id, {
        title: 'Closed 5 Anon',
        mode: 'ANONYMOUS',
        status: 'CLOSED',
        questions: [{ type: 'RATING', text: 'Rate 5', required: true }],
      });
      for (let i = 0; i < 5; i++) {
        await seedAnonymousResponse(closedFive.id, respondents[i].id, [
          { questionId: closedFive.questions[0].id, ratingValue: 5 },
        ]);
      }
      const resFive = await request(app)
        .get(`/api/v1/surveys/${closedFive.id}/summary`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(resFive.status).toBe(200);
      expect(resFive.body.data).toMatchObject({
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 5,
        suppressed: false,
        suppressionReason: null,
      });
      expect(resFive.body.data.questions).toHaveLength(1);
    });

    it('respects custom ANON_MIN_RESPONSES configuration value (e.g. 3)', async () => {
      const prevThreshold = process.env.ANON_MIN_RESPONSES;
      process.env.ANON_MIN_RESPONSES = '3';

      try {
        const owner1 = await createUser({
          email: 'owner1-f07-06-cfg@example.edu',
          password: 'Password123!',
          role: 'SURVEY_OWNER',
        });
        const ownerToken = await loginAs(owner1.email);

        const respondents = await Promise.all(
          Array.from({ length: 3 }, (_, idx) =>
            createUser({
              email: `resp-f07-06-cfg-${idx}@example.edu`,
              password: 'Password123!',
              role: 'RESPONDENT',
            })
          )
        );

        const survey = await createSurveyWithQuestions(owner1.id, {
          title: 'Custom Threshold Anon',
          mode: 'ANONYMOUS',
          status: 'CLOSED',
          questions: [{ type: 'RATING', text: 'Rate cfg', required: true }],
        });

        for (let i = 0; i < 2; i++) {
          await seedAnonymousResponse(survey.id, respondents[i].id, [
            { questionId: survey.questions[0].id, ratingValue: 4 },
          ]);
        }

        const twoRes = await request(app)
          .get(`/api/v1/surveys/${survey.id}/summary`)
          .set('Authorization', `Bearer ${ownerToken}`);
        expect(twoRes.status).toBe(200);
        expect(twoRes.body.data).toMatchObject({
          totalResponses: 2,
          suppressed: true,
          suppressionReason: 'BELOW_THRESHOLD',
          questions: [],
        });

        await seedAnonymousResponse(survey.id, respondents[2].id, [
          { questionId: survey.questions[0].id, ratingValue: 5 },
        ]);

        const threeRes = await request(app)
          .get(`/api/v1/surveys/${survey.id}/summary`)
          .set('Authorization', `Bearer ${ownerToken}`);
        expect(threeRes.status).toBe(200);
        expect(threeRes.body.data).toMatchObject({
          totalResponses: 3,
          suppressed: false,
          suppressionReason: null,
        });
        expect(threeRes.body.data.questions).toHaveLength(1);
      } finally {
        if (prevThreshold === undefined) {
          delete process.env.ANON_MIN_RESPONSES;
        } else {
          process.env.ANON_MIN_RESPONSES = prevThreshold;
        }
      }
    });
  });
});
