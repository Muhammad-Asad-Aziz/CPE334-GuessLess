import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { clearDatabase } from '../helpers/db';
import {
  createUser,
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

describe('F-05 Survey Edit & Delete Integration Tests (TDD)', () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  describe('TEST-F05-01: Atomic DRAFT Edit & Strict Validation (AC-F05-01, FR-12, DD-17)', () => {
    it('replaces entire question/option tree atomically in one transaction and updates metadata', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const token = await loginAs(owner1.email);

      const draft = await createSurveyWithQuestions(owner1.id, {
        title: 'Original Draft',
        description: 'Old description',
        status: 'DRAFT',
        questions: [
          {
            type: 'SINGLE_CHOICE',
            text: 'Old choice?',
            required: true,
            options: [{ text: 'Old A' }, { text: 'Old B' }],
          },
          {
            type: 'RATING',
            text: 'Old rating',
            required: true,
          },
        ],
      });
      const oldQuestionIds = draft.questions.map((q) => q.id);
      const futureCloseAt = new Date(Date.now() + 72 * 3600_000).toISOString();

      const res = await request(app)
        .patch(`/api/v1/surveys/${draft.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: '  Updated Lab Feedback  ',
          description: 'Updated instructions',
          mode: 'IDENTIFIED',
          maxResponses: 50,
          closeAt: futureCloseAt,
          questions: [
            {
              type: 'RATING',
              text: 'New first rating',
              required: false,
            },
            {
              type: 'SINGLE_CHOICE',
              text: 'New second choice',
              required: true,
              options: [{ text: 'Alpha' }, { text: 'Beta' }, { text: 'Gamma' }],
            },
            {
              type: 'RATING',
              text: 'New third rating',
              required: true,
            },
          ],
        });

      expect(res.status).toBe(200);
      expect('ownerId' in res.body.data).toBe(false);
      expect(JSON.stringify(res.body)).not.toContain(owner1.id);
      expect(res.body.data).toMatchObject({
        id: draft.id,
        title: 'Updated Lab Feedback',
        description: 'Updated instructions',
        mode: 'IDENTIFIED',
        status: 'DRAFT',
        maxResponses: 50,
        closeAt: futureCloseAt,
      });
      expect(res.body.data.questions).toHaveLength(3);
      expect(res.body.data.questions.map((q: any) => q.position)).toEqual([1, 2, 3]);
      expect(res.body.data.questions[1].options.map((o: any) => o.position)).toEqual([1, 2, 3]);
      expect(res.body.data.questions[1].options.map((o: any) => o.text)).toEqual([
        'Alpha',
        'Beta',
        'Gamma',
      ]);

      // Verify old questions are completely removed from PostgreSQL (DD-17)
      const oldRows = await prisma.question.findMany({
        where: { id: { in: oldQuestionIds } },
      });
      expect(oldRows).toHaveLength(0);

      const dbQuestions = await prisma.question.findMany({
        where: { surveyId: draft.id },
        orderBy: { position: 'asc' },
        include: { options: { orderBy: { position: 'asc' } } },
      });
      expect(dbQuestions).toHaveLength(3);
      expect(dbQuestions.map((q) => q.position)).toEqual([1, 2, 3]);
      expect(dbQuestions[1].options.map((o) => o.text)).toEqual(['Alpha', 'Beta', 'Gamma']);
    });

    it('leaves omitted fields and questions untouched during a partial DRAFT edit', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const token = await loginAs(owner1.email);
      const futureClose = new Date(Date.now() + 48 * 3600_000);

      const draft = await createSurveyWithQuestions(owner1.id, {
        title: 'Initial Title',
        description: 'Keep this description',
        status: 'DRAFT',
        maxResponses: 25,
        closeAt: futureClose,
        questions: [{ type: 'RATING', text: 'Keep this question', required: true }],
      });

      const res = await request(app)
        .patch(`/api/v1/surveys/${draft.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Only Title Changed' });

      expect(res.status).toBe(200);
      expect(res.body.data.title).toBe('Only Title Changed');
      expect(res.body.data.description).toBe('Keep this description');
      expect(res.body.data.maxResponses).toBe(25);
      expect(res.body.data.closeAt).toBe(futureClose.toISOString());
      expect(res.body.data.questions).toHaveLength(1);
      expect(res.body.data.questions[0].id).toBe(draft.questions[0].id);
    });

    it('allows incomplete DRAFT edits (empty title, <2 choice options, and clearing questions)', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const token = await loginAs(owner1.email);

      const draft = await createSurveyWithQuestions(owner1.id, {
        title: 'Draft To Clear',
        status: 'DRAFT',
      });

      const incompleteRes = await request(app)
        .patch(`/api/v1/surveys/${draft.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: '',
          questions: [
            {
              type: 'SINGLE_CHOICE',
              text: 'Incomplete choice',
              options: [{ text: 'Only one' }],
            },
          ],
        });

      expect(incompleteRes.status).toBe(200);
      expect(incompleteRes.body.data.status).toBe('DRAFT');
      expect(incompleteRes.body.data.title).toBe('');
      expect(incompleteRes.body.data.questions).toHaveLength(1);
      expect(incompleteRes.body.data.questions[0].options).toHaveLength(1);

      const emptyQRes = await request(app)
        .patch(`/api/v1/surveys/${draft.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ questions: [] });

      expect(emptyQRes.status).toBe(200);
      expect(emptyQRes.body.data.questions).toEqual([]);
      const remaining = await prisma.question.count({ where: { surveyId: draft.id } });
      expect(remaining).toBe(0);
    });

    it('rejects unknown/server-owned fields on PATCH with 400 VALIDATION_ERROR and leaves DB unchanged', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const token = await loginAs(owner1.email);

      const draft = await createSurveyWithQuestions(owner1.id, {
        title: 'Immutable OwnerId Draft',
        status: 'DRAFT',
      });

      for (const field of [
        'ownerId',
        'status',
        'publishedAt',
        'closedAt',
        'id',
        'role',
        'userId',
        'submittedAt',
      ]) {
        const res = await request(app)
          .patch(`/api/v1/surveys/${draft.id}`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            title: 'Should Not Persist',
            [field]: 'spoofed-value',
          });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(res.body.error.details).toEqual(
          expect.arrayContaining([expect.objectContaining({ field })])
        );
      }

      const dbSurvey = await prisma.survey.findUnique({ where: { id: draft.id } });
      expect(dbSurvey!.title).toBe('Immutable OwnerId Draft');
    });
  });

  describe('TEST-F05-02: Post-Publish & Closed Edit Rules (AC-F05-02, FR-12, FR-14, BR-03, BR-04)', () => {
    it('allows title, description, and future/null closeAt on open PUBLISHED survey, and rejects blank title or past closeAt', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const token = await loginAs(owner1.email);

      const pub = await createSurveyWithQuestions(owner1.id, {
        title: 'Open Published Survey',
        description: 'Original instructions',
        status: 'PUBLISHED',
      });

      const futureClose = new Date(Date.now() + 96 * 3600_000).toISOString();
      const updateMeta = await request(app)
        .patch(`/api/v1/surveys/${pub.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Corrected Published Title',
          description: 'Updated instructions',
          closeAt: futureClose,
        });

      expect(updateMeta.status).toBe(200);
      expect(updateMeta.body.data.title).toBe('Corrected Published Title');
      expect(updateMeta.body.data.description).toBe('Updated instructions');
      expect(updateMeta.body.data.closeAt).toBe(futureClose);
      expect(updateMeta.body.data.status).toBe('PUBLISHED');

      const clearClose = await request(app)
        .patch(`/api/v1/surveys/${pub.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ closeAt: null });

      expect(clearClose.status).toBe(200);
      expect(clearClose.body.data.closeAt).toBeNull();

      const pastClose = new Date(Date.now() - 60_000).toISOString();
      const badClose = await request(app)
        .patch(`/api/v1/surveys/${pub.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ closeAt: pastClose });

      expect(badClose.status).toBe(400);
      expect(badClose.body.error.code).toBe('VALIDATION_ERROR');
      expect(badClose.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'closeAt' })])
      );

      const blankTitle = await request(app)
        .patch(`/api/v1/surveys/${pub.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: '   ' });

      expect(blankTitle.status).toBe(400);
      expect(blankTitle.body.error.code).toBe('VALIDATION_ERROR');
      expect(blankTitle.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'title' })])
      );

      const dbSurvey = await prisma.survey.findUnique({ where: { id: pub.id } });
      expect(dbSurvey!.title).toBe('Corrected Published Title');
      expect(dbSurvey!.closeAt).toBeNull();
    });

    it('returns 409 SURVEY_LOCKED when changing questions, mode, or maxResponses on PUBLISHED survey', async () => {
      const owner1 = await createUser({
        email: 'owner1@example.edu',
        password: 'Password123!',
        role: 'SURVEY_OWNER',
      });
      const token = await loginAs(owner1.email);

      const pub = await createSurveyWithQuestions(owner1.id, {
        title: 'Locked Structure Survey',
        status: 'PUBLISHED',
        maxResponses: 10,
      });

      const lockedPayloads: Array<Record<string, unknown>> = [
        { questions: [{ type: 'RATING', text: 'Injected question', required: true }] },
        { mode: 'ANONYMOUS' },
        { mode: 'IDENTIFIED' },
        { maxResponses: 20 },
        { maxResponses: null },
        {
          title: 'Mixed Title Should Not Apply',
          questions: [{ type: 'RATING', text: 'Locked' }],
        },
      ];

      for (const payload of lockedPayloads) {
        const res = await request(app)
          .patch(`/api/v1/surveys/${pub.id}`)
          .set('Authorization', `Bearer ${token}`)
          .send(payload);

        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('SURVEY_LOCKED');
      }

      const dbSurvey = await prisma.survey.findUnique({
        where: { id: pub.id },
        include: { questions: true },
      });
      expect(dbSurvey!.title).toBe('Locked Structure Survey');
      expect(dbSurvey!.maxResponses).toBe(10);
      expect(dbSurvey!.questions).toHaveLength(1);
      expect(dbSurvey!.questions[0].id).toBe(pub.questions[0].id);
    });

    it('allows title/description on CLOSED surveys (manual, quota, expired), freezes closeAt (409 INVALID_STATE_TRANSITION), and locks questions/mode/quota (409 SURVEY_LOCKED)', async () => {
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

      // (a) Manually closed survey
      const manualClosed = await createSurveyWithQuestions(owner1.id, {
        title: 'Manual Closed',
        status: 'CLOSED',
      });

      // (b) Quota auto-closed survey via real submission
      const quotaClosed = await createSurveyWithQuestions(owner1.id, {
        title: 'Quota Closed',
        status: 'PUBLISHED',
        maxResponses: 1,
        questions: [{ type: 'RATING', text: 'Rate quota' }],
      });
      const submitRes = await request(app)
        .post(`/api/v1/surveys/${quotaClosed.id}/responses`)
        .set('Authorization', `Bearer ${respToken}`)
        .send({ answers: [{ questionId: quotaClosed.questions[0].id, rating: 5 }] });
      expect(submitRes.status).toBe(201);

      // (c) Scheduled-close expired survey (stored PUBLISHED, closeAt in past)
      const pastClose = new Date(Date.now() - 120_000);
      const expiredClosed = await createSurveyWithQuestions(owner1.id, {
        title: 'Expired Closed',
        status: 'PUBLISHED',
        closeAt: pastClose,
      });

      const futureClose = new Date(Date.now() + 72 * 3600_000).toISOString();

      for (const survey of [manualClosed, quotaClosed, expiredClosed]) {
        const metaRes = await request(app)
          .patch(`/api/v1/surveys/${survey.id}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            title: `${survey.title} Renamed`,
            description: 'Post-close note',
          });
        expect(metaRes.status).toBe(200);
        expect(metaRes.body.data.title).toBe(`${survey.title} Renamed`);
        expect(metaRes.body.data.status).toBe('CLOSED');

        const setCloseRes = await request(app)
          .patch(`/api/v1/surveys/${survey.id}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ closeAt: futureClose });
        expect(setCloseRes.status).toBe(409);
        expect(setCloseRes.body.error.code).toBe('INVALID_STATE_TRANSITION');

        const clearCloseRes = await request(app)
          .patch(`/api/v1/surveys/${survey.id}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ closeAt: null });
        expect(clearCloseRes.status).toBe(409);
        expect(clearCloseRes.body.error.code).toBe('INVALID_STATE_TRANSITION');

        const lockedRes = await request(app)
          .patch(`/api/v1/surveys/${survey.id}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ questions: [{ type: 'RATING', text: 'Illegal edit' }] });
        expect(lockedRes.status).toBe(409);
        expect(lockedRes.body.error.code).toBe('SURVEY_LOCKED');

        const modeRes = await request(app)
          .patch(`/api/v1/surveys/${survey.id}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ mode: 'IDENTIFIED' });
        expect(modeRes.status).toBe(409);
        expect(modeRes.body.error.code).toBe('SURVEY_LOCKED');

        const quotaRes = await request(app)
          .patch(`/api/v1/surveys/${survey.id}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ maxResponses: 50 });
        expect(quotaRes.status).toBe(409);
        expect(quotaRes.body.error.code).toBe('SURVEY_LOCKED');
      }

      const dbExpired = await prisma.survey.findUnique({ where: { id: expiredClosed.id } });
      expect(dbExpired!.closeAt?.toISOString()).toBe(pastClose.toISOString());
    });
  });

  describe('TEST-F05-03: Draft Deletion vs Published/Closed Retention (AC-F05-03, FR-13, BR-12)', () => {
    it('deletes DRAFT survey (204) cascading questions, options, and eligibility rows, and blocks deleting PUBLISHED/CLOSED (409 SURVEY_LOCKED)', async () => {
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
      const token = await loginAs(owner1.email);

      const draft = await createSurveyWithQuestions(owner1.id, {
        title: 'Deletable Draft',
        status: 'DRAFT',
        eligibility: 'SELECTED',
      });
      await prisma.surveyEligibility.create({
        data: { surveyId: draft.id, respondentId: resp1.id },
      });

      const pub = await createSurveyWithQuestions(owner1.id, {
        title: 'Retained Published',
        status: 'PUBLISHED',
      });
      await createResponse(pub.id, resp1.id, [
        { questionId: pub.questions[0].id, optionId: pub.questions[0].options[0].id },
      ]);

      const closed = await createSurveyWithQuestions(owner1.id, {
        title: 'Retained Closed',
        status: 'CLOSED',
      });
      await createResponse(closed.id, resp1.id, [
        { questionId: closed.questions[0].id, optionId: closed.questions[0].options[0].id },
      ]);

      const expired = await createSurveyWithQuestions(owner1.id, {
        title: 'Retained Expired',
        status: 'PUBLISHED',
        closeAt: new Date(Date.now() - 60_000),
      });

      // 1. Delete DRAFT -> 204
      const delDraft = await request(app)
        .delete(`/api/v1/surveys/${draft.id}`)
        .set('Authorization', `Bearer ${token}`);

      expect(delDraft.status).toBe(204);
      expect(delDraft.text).toBe('');

      expect(await prisma.survey.findUnique({ where: { id: draft.id } })).toBeNull();
      expect(await prisma.question.count({ where: { surveyId: draft.id } })).toBe(0);
      expect(await prisma.option.count({ where: { question: { surveyId: draft.id } } })).toBe(0);
      expect(await prisma.surveyEligibility.count({ where: { surveyId: draft.id } })).toBe(0);

      // 2. Delete PUBLISHED, CLOSED, and expired -> 409 SURVEY_LOCKED with data retained
      for (const nonDraft of [pub, closed, expired]) {
        const delRes = await request(app)
          .delete(`/api/v1/surveys/${nonDraft.id}`)
          .set('Authorization', `Bearer ${token}`);

        expect(delRes.status).toBe(409);
        expect(delRes.body.error.code).toBe('SURVEY_LOCKED');
      }

      expect(await prisma.survey.findUnique({ where: { id: pub.id } })).not.toBeNull();
      expect(await prisma.survey.findUnique({ where: { id: closed.id } })).not.toBeNull();
      expect(await prisma.survey.findUnique({ where: { id: expired.id } })).not.toBeNull();
      expect(await prisma.response.count({ where: { surveyId: pub.id } })).toBe(1);
      expect(await prisma.response.count({ where: { surveyId: closed.id } })).toBe(1);
    });
  });
});
