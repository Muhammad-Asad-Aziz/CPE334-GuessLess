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

async function seedDatedResponse(params: {
  surveyId: string;
  mode: 'IDENTIFIED' | 'ANONYMOUS';
  respondentId: string;
  submittedAt: Date;
  selectionsByQuestion?: Array<{ questionId: string; optionIds: string[] }>;
  ratingsByQuestion?: Array<{ questionId: string; ratingValue: number }>;
  textsByQuestion?: Array<{ questionId: string; textValue: string }>;
}) {
  const dayDate = new Date(`${calendarDay(params.submittedAt)}T00:00:00.000Z`);
  return prisma.$transaction(async (tx) => {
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
        submittedAt: params.mode === 'IDENTIFIED' ? params.submittedAt : null,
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

    return resp;
  });
}

describe('F-08 Individual Response Inspection & Date-Filtered Analysis Integration Tests', () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  describe('TEST-F08-01: Owner inspects individual responses for IDENTIFIED surveys only (AC-F08-01, FR-18, BR-05, BR-10)', () => {
    it('lists paginated individual responses (submittedAt DESC) and opens detail on published/closed IDENTIFIED surveys, returns 404 on ANONYMOUS and 409 on DRAFT', async () => {
      const owner1 = await createUser({
        email: 'owner1-f08-01@example.edu',
        displayName: 'Owner One',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1-f08-01@example.edu',
        displayName: 'Respondent One',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2-f08-01@example.edu',
        displayName: 'Respondent Two',
        password: 'Password123!',
        role: 'RESPONDENT',
      });

      const identSurvey = await createSurvey(owner1.id, {
        title: 'Identified Inspection Survey',
        mode: 'IDENTIFIED',
        status: 'PUBLISHED',
      });
      const q1 = await createQuestion(identSurvey.id, {
        position: 1,
        type: 'SINGLE_CHOICE',
        text: 'Overall pace?',
        required: true,
      });
      const o1a = await createOption(q1.id, { position: 1, text: 'Fast' });
      const o1b = await createOption(q1.id, { position: 2, text: 'Balanced' });
      const q2 = await createQuestion(identSurvey.id, {
        position: 2,
        type: 'MULTIPLE_CHOICE',
        text: 'Helpful sessions?',
        required: false,
      });
      const o2a = await createOption(q2.id, { position: 1, text: 'Lecture' });
      const o2b = await createOption(q2.id, { position: 2, text: 'Workshop' });
      const q3 = await createQuestion(identSurvey.id, {
        position: 3,
        type: 'RATING',
        text: 'Rate instructor',
        required: true,
      });
      const q4 = await createQuestion(identSurvey.id, {
        position: 4,
        type: 'FREE_TEXT',
        text: 'Any comments?',
        required: false,
      });

      const r1 = await seedDatedResponse({
        surveyId: identSurvey.id,
        mode: 'IDENTIFIED',
        respondentId: resp1.id,
        submittedAt: new Date('2026-11-28T09:00:00.000Z'),
        selectionsByQuestion: [
          { questionId: q1.id, optionIds: [o1b.id] },
          { questionId: q2.id, optionIds: [o2b.id, o2a.id] },
        ],
        ratingsByQuestion: [{ questionId: q3.id, ratingValue: 5 }],
        textsByQuestion: [{ questionId: q4.id, textValue: 'Great lab!' }],
      });

      const r2 = await seedDatedResponse({
        surveyId: identSurvey.id,
        mode: 'IDENTIFIED',
        respondentId: resp2.id,
        submittedAt: new Date('2026-11-29T05:12:00.000Z'),
        selectionsByQuestion: [{ questionId: q1.id, optionIds: [o1a.id] }],
        ratingsByQuestion: [{ questionId: q3.id, ratingValue: 4 }],
      });

      const draftSurvey = await createSurvey(owner1.id, {
        title: 'Draft Inspection Survey',
        mode: 'IDENTIFIED',
        status: 'DRAFT',
      });
      await createQuestion(draftSurvey.id, {
        position: 1,
        type: 'RATING',
        text: 'Draft Q',
        required: true,
      });

      const anonSurvey = await createSurvey(owner1.id, {
        title: 'Anonymous Inspection Survey',
        mode: 'ANONYMOUS',
        status: 'CLOSED',
      });
      const anonQ = await createQuestion(anonSurvey.id, {
        position: 1,
        type: 'RATING',
        text: 'Anon Q',
        required: true,
      });
      const anonR = await seedDatedResponse({
        surveyId: anonSurvey.id,
        mode: 'ANONYMOUS',
        respondentId: resp1.id,
        submittedAt: new Date('2026-11-29T06:00:00.000Z'),
        ratingsByQuestion: [{ questionId: anonQ.id, ratingValue: 5 }],
      });

      const ownerToken = await loginAs(owner1.email);

      // 1. List responses on PUBLISHED IDENTIFIED survey (ordered submittedAt DESC)
      const listRes = await request(app)
        .get(`/api/v1/surveys/${identSurvey.id}/responses?page=1&pageSize=20`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body).toEqual({
        data: [
          {
            responseId: r2.id,
            respondentDisplayName: 'Respondent Two',
            submittedAt: '2026-11-29T05:12:00.000Z',
          },
          {
            responseId: r1.id,
            respondentDisplayName: 'Respondent One',
            submittedAt: '2026-11-28T09:00:00.000Z',
          },
        ],
        meta: { page: 1, pageSize: 20, total: 2 },
      });
      const listRaw = JSON.stringify(listRes.body);
      expect(listRaw).not.toContain(resp1.email);
      expect(listRaw).not.toContain(resp2.email);
      expect(listRaw).not.toContain('$2b$');

      // Pagination check
      const page2Res = await request(app)
        .get(`/api/v1/surveys/${identSurvey.id}/responses?page=2&pageSize=1`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(page2Res.status).toBe(200);
      expect(page2Res.body.data).toHaveLength(1);
      expect(page2Res.body.data[0].responseId).toBe(r1.id);
      expect(page2Res.body.meta).toEqual({ page: 2, pageSize: 1, total: 2 });

      // 2. Open individual response detail (ordered questions & options, plus skipped optional questions)
      const detailR1Res = await request(app)
        .get(`/api/v1/surveys/${identSurvey.id}/responses/${r1.id}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(detailR1Res.status).toBe(200);
      expect(detailR1Res.body.data).toEqual({
        responseId: r1.id,
        surveyId: identSurvey.id,
        respondentDisplayName: 'Respondent One',
        submittedAt: '2026-11-28T09:00:00.000Z',
        answers: [
          {
            questionId: q1.id,
            position: 1,
            text: 'Overall pace?',
            type: 'SINGLE_CHOICE',
            selectedOptions: [{ id: o1b.id, text: 'Balanced' }],
            rating: null,
            textValue: null,
          },
          {
            questionId: q2.id,
            position: 2,
            text: 'Helpful sessions?',
            type: 'MULTIPLE_CHOICE',
            selectedOptions: [
              { id: o2a.id, text: 'Lecture' },
              { id: o2b.id, text: 'Workshop' },
            ],
            rating: null,
            textValue: null,
          },
          {
            questionId: q3.id,
            position: 3,
            text: 'Rate instructor',
            type: 'RATING',
            selectedOptions: [],
            rating: 5,
            textValue: null,
          },
          {
            questionId: q4.id,
            position: 4,
            text: 'Any comments?',
            type: 'FREE_TEXT',
            selectedOptions: [],
            rating: null,
            textValue: 'Great lab!',
          },
        ],
      });

      const detailR2Res = await request(app)
        .get(`/api/v1/surveys/${identSurvey.id}/responses/${r2.id}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(detailR2Res.status).toBe(200);
      expect(detailR2Res.body.data.answers[1]).toMatchObject({
        questionId: q2.id,
        selectedOptions: [],
        rating: null,
        textValue: null,
      });
      expect(detailR2Res.body.data.answers[3]).toMatchObject({
        questionId: q4.id,
        selectedOptions: [],
        rating: null,
        textValue: null,
      });

      // 3. Works after survey closes as well
      const closeRes = await request(app)
        .post(`/api/v1/surveys/${identSurvey.id}/close`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({});
      expect(closeRes.status).toBe(200);

      const closedListRes = await request(app)
        .get(`/api/v1/surveys/${identSurvey.id}/responses`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(closedListRes.status).toBe(200);
      expect(closedListRes.body.data).toHaveLength(2);

      // 4. Missing UUID, non-UUID, and responseId from another survey -> 404 NOT_FOUND
      const otherIdentSurvey = await createSurvey(owner1.id, {
        title: 'Other Identified Survey',
        mode: 'IDENTIFIED',
        status: 'PUBLISHED',
      });
      const missingUuidRes = await request(app)
        .get(`/api/v1/surveys/${identSurvey.id}/responses/${crypto.randomUUID()}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      const nonUuidRes = await request(app)
        .get(`/api/v1/surveys/${identSurvey.id}/responses/not-a-uuid`)
        .set('Authorization', `Bearer ${ownerToken}`);
      const wrongSurveyRes = await request(app)
        .get(`/api/v1/surveys/${otherIdentSurvey.id}/responses/${r1.id}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      for (const badRes of [missingUuidRes, nonUuidRes, wrongSurveyRes]) {
        expect(badRes.status).toBe(404);
        expect(badRes.body.error.code).toBe('NOT_FOUND');
      }

      // 5. ANONYMOUS survey -> 404 NOT_FOUND on both list & detail
      const anonListRes = await request(app)
        .get(`/api/v1/surveys/${anonSurvey.id}/responses`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(anonListRes.status).toBe(404);
      expect(anonListRes.body.error.code).toBe('NOT_FOUND');

      const anonDetailRes = await request(app)
        .get(`/api/v1/surveys/${anonSurvey.id}/responses/${anonR.id}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(anonDetailRes.status).toBe(404);
      expect(anonDetailRes.body.error.code).toBe('NOT_FOUND');

      // 6. DRAFT survey -> 409 SURVEY_NOT_PUBLISHED on both list & detail
      const draftListRes = await request(app)
        .get(`/api/v1/surveys/${draftSurvey.id}/responses`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(draftListRes.status).toBe(409);
      expect(draftListRes.body.error.code).toBe('SURVEY_NOT_PUBLISHED');

      const draftDetailRes = await request(app)
        .get(`/api/v1/surveys/${draftSurvey.id}/responses/${crypto.randomUUID()}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(draftDetailRes.status).toBe(409);
      expect(draftDetailRes.body.error.code).toBe('SURVEY_NOT_PUBLISHED');
    });
  });

  describe('TEST-F08-02: Date-range filter uses inclusive Asia/Bangkok days and returns dailyCounts (AC-F08-02, FR-19, D-14)', () => {
    it('filters responses across UTC+7 midnight boundary (16:30Z vs 17:30Z), supports partial ranges, and rejects invalid/inverted ranges with 400', async () => {
      const owner1 = await createUser({
        email: 'owner1-f08-02@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1-f08-02@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const resp2 = await createUser({
        email: 'resp2-f08-02@example.edu',
        password: 'Password123!',
        role: 'RESPONDENT',
      });

      const survey = await createSurvey(owner1.id, {
        title: 'Bangkok Boundary Survey',
        mode: 'IDENTIFIED',
        status: 'PUBLISHED',
      });
      const qChoice = await createQuestion(survey.id, {
        position: 1,
        type: 'SINGLE_CHOICE',
        text: 'Session?',
        required: true,
      });
      const oDay1 = await createOption(qChoice.id, { position: 1, text: 'Day 1 Opt' });
      const oDay2 = await createOption(qChoice.id, { position: 2, text: 'Day 2 Opt' });
      const qRating = await createQuestion(survey.id, {
        position: 2,
        type: 'RATING',
        text: 'Score?',
        required: true,
      });
      const qText = await createQuestion(survey.id, {
        position: 3,
        type: 'FREE_TEXT',
        text: 'Notes?',
        required: false,
      });

      // 2026-11-28T16:30:00.000Z == 2026-11-28 23:30 Asia/Bangkok
      await seedDatedResponse({
        surveyId: survey.id,
        mode: 'IDENTIFIED',
        respondentId: resp1.id,
        submittedAt: new Date('2026-11-28T16:30:00.000Z'),
        selectionsByQuestion: [{ questionId: qChoice.id, optionIds: [oDay1.id] }],
        ratingsByQuestion: [{ questionId: qRating.id, ratingValue: 2 }],
        textsByQuestion: [{ questionId: qText.id, textValue: 'Nov 28 comment' }],
      });

      // 2026-11-28T17:30:00.000Z == 2026-11-29 00:30 Asia/Bangkok
      await seedDatedResponse({
        surveyId: survey.id,
        mode: 'IDENTIFIED',
        respondentId: resp2.id,
        submittedAt: new Date('2026-11-28T17:30:00.000Z'),
        selectionsByQuestion: [{ questionId: qChoice.id, optionIds: [oDay2.id] }],
        ratingsByQuestion: [{ questionId: qRating.id, ratingValue: 5 }],
        textsByQuestion: [{ questionId: qText.id, textValue: 'Nov 29 comment' }],
      });

      const ownerToken = await loginAs(owner1.email);

      // 1. Exact Bangkok day 2026-11-29 -> only response 2
      const nov29Res = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary?from=2026-11-29&to=2026-11-29`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(nov29Res.status).toBe(200);
      expect(nov29Res.body.data).toMatchObject({
        surveyId: survey.id,
        totalResponses: 1,
        countsOnly: false,
        suppressed: false,
        suppressionReason: null,
        dailyCounts: [{ day: '2026-11-29', count: 1 }],
      });
      expect(nov29Res.body.data.questions[0]).toMatchObject({
        questionId: qChoice.id,
        answered: 1,
        options: [
          { optionId: oDay1.id, text: 'Day 1 Opt', count: 0, percent: 0 },
          { optionId: oDay2.id, text: 'Day 2 Opt', count: 1, percent: 100 },
        ],
      });
      expect(nov29Res.body.data.questions[1]).toMatchObject({
        questionId: qRating.id,
        answered: 1,
        mean: 5,
        distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 1 },
      });
      expect(nov29Res.body.data.questions[2]).toMatchObject({
        questionId: qText.id,
        answered: 1,
        answers: ['Nov 29 comment'],
      });

      // 2. from-only (>= 2026-11-28) -> both in chronological order
      const fromOnlyRes = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary?from=2026-11-28`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(fromOnlyRes.status).toBe(200);
      expect(fromOnlyRes.body.data.totalResponses).toBe(2);
      expect(fromOnlyRes.body.data.dailyCounts).toEqual([
        { day: '2026-11-28', count: 1 },
        { day: '2026-11-29', count: 1 },
      ]);
      expect(fromOnlyRes.body.data.questions[1].mean).toBe(3.5);

      // 3. to-only (<= 2026-11-28) -> only response 1
      const toOnlyRes = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary?to=2026-11-28`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(toOnlyRes.status).toBe(200);
      expect(toOnlyRes.body.data.totalResponses).toBe(1);
      expect(toOnlyRes.body.data.dailyCounts).toEqual([{ day: '2026-11-28', count: 1 }]);
      expect(toOnlyRes.body.data.questions[1].mean).toBe(2);

      // 4. Invalid / inverted / unknown query params -> 400 VALIDATION_ERROR
      const badCalendarRes = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary?from=2026-02-30`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(badCalendarRes.status).toBe(400);
      expect(badCalendarRes.body.error.code).toBe('VALIDATION_ERROR');
      expect(badCalendarRes.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'from' })])
      );

      const badFormatRes = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary?to=not-a-date`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(badFormatRes.status).toBe(400);
      expect(badFormatRes.body.error.code).toBe('VALIDATION_ERROR');
      expect(badFormatRes.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'to' })])
      );

      const invertedRes = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary?from=2026-11-30&to=2026-11-28`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(invertedRes.status).toBe(400);
      expect(invertedRes.body.error.code).toBe('VALIDATION_ERROR');
      expect(invertedRes.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'from' })])
      );

      const extraParamRes = await request(app)
        .get(`/api/v1/surveys/${survey.id}/summary?extra=1`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(extraParamRes.status).toBe(400);
      expect(extraParamRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('TEST-F08-03 (TDD): Anonymous date filters show counts only and honor BR-11/BR-14 (AC-F08-03, FR-19, BR-11, BR-14)', () => {
    it('suppresses open and <5 filtered anonymous summaries, and returns countsOnly: true with dailyCounts and questions: [] when closed >= 5', async () => {
      const owner1 = await createUser({
        email: 'owner1-f08-03@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const respondents = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          createUser({
            email: `resp${i + 1}-f08-03@example.edu`,
            password: 'Password123!',
            role: 'RESPONDENT',
          })
        )
      );
      const ownerToken = await loginAs(owner1.email);

      const anonSurvey = await createSurvey(owner1.id, {
        title: 'Anonymous Course Feedback',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
      });
      const qRat = await createQuestion(anonSurvey.id, {
        position: 1,
        type: 'RATING',
        text: 'Rate course',
        required: true,
      });
      const qText = await createQuestion(anonSurvey.id, {
        position: 2,
        type: 'FREE_TEXT',
        text: 'Private anonymous comment',
        required: true,
      });

      // 2 on 2026-11-28, 4 on 2026-11-29 (total 6 >= 5)
      for (let i = 0; i < 6; i++) {
        const submittedAt =
          i < 2
            ? new Date('2026-11-28T10:00:00.000Z')
            : new Date('2026-11-29T04:00:00.000Z');
        await seedDatedResponse({
          surveyId: anonSurvey.id,
          mode: 'ANONYMOUS',
          respondentId: respondents[i].id,
          submittedAt,
          ratingsByQuestion: [{ questionId: qRat.id, ratingValue: 5 }],
          textsByQuestion: [{ questionId: qText.id, textValue: `SecretAnonText-${i}` }],
        });
      }

      // 1. Open ANONYMOUS >= 5 with date filter -> SURVEY_OPEN, dailyCounts: [], questions: []
      const openFilteredRes = await request(app)
        .get(`/api/v1/surveys/${anonSurvey.id}/summary?from=2026-11-28&to=2026-11-29`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(openFilteredRes.status).toBe(200);
      expect(openFilteredRes.body.data).toMatchObject({
        surveyId: anonSurvey.id,
        status: 'PUBLISHED',
        mode: 'ANONYMOUS',
        totalResponses: 6,
        suppressed: true,
        suppressionReason: 'SURVEY_OPEN',
        countsOnly: false,
        dailyCounts: [],
        questions: [],
      });
      expect(JSON.stringify(openFilteredRes.body)).not.toContain('SecretAnonText-');

      // Close the survey
      const closeRes = await request(app)
        .post(`/api/v1/surveys/${anonSurvey.id}/close`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({});
      expect(closeRes.status).toBe(200);

      // 2. Closed ANONYMOUS >= 5 with date filter (full span) -> countsOnly: true, dailyCounts present, questions: []
      const closedFilteredRes = await request(app)
        .get(`/api/v1/surveys/${anonSurvey.id}/summary?from=2026-11-28&to=2026-11-29`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(closedFilteredRes.status).toBe(200);
      expect(closedFilteredRes.body.data).toEqual({
        surveyId: anonSurvey.id,
        title: 'Anonymous Course Feedback',
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 6,
        maxResponses: null,
        suppressed: false,
        suppressionReason: null,
        countsOnly: true,
        dailyCounts: [
          { day: '2026-11-28', count: 2 },
          { day: '2026-11-29', count: 4 },
        ],
        questions: [],
      });
      expect(JSON.stringify(closedFilteredRes.body)).not.toContain('SecretAnonText-');

      // 3. Closed ANONYMOUS >= 5 with single-day filter (subset = 2, total = 6 >= 5) -> countsOnly: true, dailyCounts for day, questions: []
      const singleDayFilteredRes = await request(app)
        .get(`/api/v1/surveys/${anonSurvey.id}/summary?from=2026-11-28&to=2026-11-28`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(singleDayFilteredRes.status).toBe(200);
      expect(singleDayFilteredRes.body.data).toMatchObject({
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 2,
        suppressed: false,
        suppressionReason: null,
        countsOnly: true,
        dailyCounts: [{ day: '2026-11-28', count: 2 }],
        questions: [],
      });
      expect(JSON.stringify(singleDayFilteredRes.body)).not.toContain('SecretAnonText-');

      // 4. Closed ANONYMOUS < 5 (4 responses) with date filter -> BELOW_THRESHOLD, dailyCounts: [], questions: []
      const smallAnon = await createSurvey(owner1.id, {
        title: 'Small Anonymous Filtered',
        mode: 'ANONYMOUS',
        status: 'CLOSED',
      });
      const smallQ = await createQuestion(smallAnon.id, {
        position: 1,
        type: 'FREE_TEXT',
        text: 'Small comment',
        required: true,
      });
      for (let i = 0; i < 4; i++) {
        await seedDatedResponse({
          surveyId: smallAnon.id,
          mode: 'ANONYMOUS',
          respondentId: respondents[i].id,
          submittedAt: new Date('2026-11-28T10:00:00.000Z'),
          textsByQuestion: [{ questionId: smallQ.id, textValue: `SmallSecret-${i}` }],
        });
      }

      const smallFilteredRes = await request(app)
        .get(`/api/v1/surveys/${smallAnon.id}/summary?from=2026-11-28&to=2026-11-29`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(smallFilteredRes.status).toBe(200);
      expect(smallFilteredRes.body.data).toMatchObject({
        surveyId: smallAnon.id,
        status: 'CLOSED',
        mode: 'ANONYMOUS',
        totalResponses: 4,
        suppressed: true,
        suppressionReason: 'BELOW_THRESHOLD',
        countsOnly: false,
        dailyCounts: [],
        questions: [],
      });
      expect(JSON.stringify(smallFilteredRes.body)).not.toContain('SmallSecret-');
    });
  });

  describe('TEST-F08-05: Role and ownership isolation across all F-08 endpoints (AC-F08-05, BR-05, BR-07, BR-08, NFR-05)', () => {
    it('returns 404 for another owner, 403 for RESPONDENT/ADMIN, and 401 for unauthenticated across all F-08 endpoints', async () => {
      const owner1 = await createUser({
        email: 'owner1-f08-05@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const owner2 = await createUser({
        email: 'owner2-f08-05@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const resp1 = await createUser({
        email: 'resp1-f08-05@example.edu',
        displayName: 'Private Resp One',
        password: 'Password123!',
        role: 'RESPONDENT',
      });
      const admin1 = await createUser({
        email: 'admin1-f08-05@example.edu',
        password: 'Password123!',
        role: 'ADMIN',
      });

      const survey = await createSurvey(owner1.id, {
        title: 'Secret Owner1 Analytics Survey',
        mode: 'IDENTIFIED',
        status: 'PUBLISHED',
      });
      const q1 = await createQuestion(survey.id, {
        position: 1,
        type: 'RATING',
        text: 'Confidential rating',
        required: true,
      });
      const resp = await seedDatedResponse({
        surveyId: survey.id,
        mode: 'IDENTIFIED',
        respondentId: resp1.id,
        submittedAt: new Date('2026-11-28T10:00:00.000Z'),
        ratingsByQuestion: [{ questionId: q1.id, ratingValue: 5 }],
      });

      const owner2Token = await loginAs(owner2.email);
      const resp1Token = await loginAs(resp1.email);
      const admin1Token = await loginAs(admin1.email);

      const endpoints = [
        `/api/v1/surveys/${survey.id}/responses`,
        `/api/v1/surveys/${survey.id}/responses/${resp.id}`,
        `/api/v1/surveys/${survey.id}/summary?from=2026-11-28&to=2026-11-29`,
        `/api/v1/surveys/${survey.id}/export?format=csv&scope=summary`,
        `/api/v1/surveys/${survey.id}/export?format=csv&scope=responses`,
      ];

      const missingId = crypto.randomUUID();
      const missingRes = await request(app)
        .get(`/api/v1/surveys/${missingId}/summary`)
        .set('Authorization', `Bearer ${owner2Token}`);
      expect(missingRes.status).toBe(404);

      for (const ep of endpoints) {
        // Unauthenticated -> 401
        const unauthRes = await request(app).get(ep);
        expect(unauthRes.status).toBe(401);
        expect(unauthRes.body.error.code).toBe('UNAUTHENTICATED');

        // Wrong roles -> 403
        for (const token of [resp1Token, admin1Token]) {
          const forbiddenRes = await request(app)
            .get(ep)
            .set('Authorization', `Bearer ${token}`);
          expect(forbiddenRes.status).toBe(403);
          expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');
          expect(forbiddenRes.body.data).toBeUndefined();
          expect(JSON.stringify(forbiddenRes.body)).not.toContain('Secret Owner1 Analytics Survey');
        }

        // Another owner -> 404 identical to missing UUID
        const otherOwnerRes = await request(app)
          .get(ep)
          .set('Authorization', `Bearer ${owner2Token}`);
        expect(otherOwnerRes.status).toBe(404);
        expect(otherOwnerRes.body.error.code).toBe('NOT_FOUND');
        expect(stripRequestId(otherOwnerRes.body)).toEqual(stripRequestId(missingRes.body));
        expect(JSON.stringify(otherOwnerRes.body)).not.toContain('Secret Owner1 Analytics Survey');
        expect(JSON.stringify(otherOwnerRes.body)).not.toContain('Private Resp One');
      }
    });
  });
});
