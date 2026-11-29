import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { clearDatabase } from '../helpers/db';
import { createUser, createSurveyWithQuestions } from '../helpers/factories';

async function loginAs(email: string, password: string = 'Password123!') {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });
  expect(res.status).toBe(200);
  return res.body.data.token as string;
}

describe('TEST-F05-04: Scheduled Close Date Validation & Automatic Closure (TDD, AC-F05-04, FR-14, BR-02, BR-04)', () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  it('rejects past closeAt on POST /surveys (400 naming closeAt) and persists future closeAt (201)', async () => {
    const owner1 = await createUser({
      email: 'owner1@example.edu',
      password: 'Password123!',
      role: 'SURVEY_OWNER',
    });
    const token = await loginAs(owner1.email);

    const pastCloseAt = new Date(Date.now() - 60_000).toISOString();
    const badRes = await request(app)
      .post('/api/v1/surveys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Past Scheduled Survey',
        closeAt: pastCloseAt,
        questions: [{ type: 'RATING', text: 'Rate it' }],
      });

    expect(badRes.status).toBe(400);
    expect(badRes.body.error.code).toBe('VALIDATION_ERROR');
    expect(badRes.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'closeAt' })])
    );
    const closeIssue = badRes.body.error.details.find((d: any) => d.field === 'closeAt');
    expect(closeIssue?.issue).not.toBe('is not an allowed field');
    expect(await prisma.survey.count()).toBe(0);

    const futureCloseAt = new Date(Date.now() + 48 * 3600_000).toISOString();
    const okRes = await request(app)
      .post('/api/v1/surveys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Future Scheduled Survey',
        closeAt: futureCloseAt,
        questions: [{ type: 'RATING', text: 'Rate it' }],
      });

    expect(okRes.status).toBe(201);
    expect(okRes.body.data.closeAt).toBe(futureCloseAt);

    const getRes = await request(app)
      .get(`/api/v1/surveys/${okRes.body.data.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.closeAt).toBe(futureCloseAt);
  });

  it('rejects past closeAt on DRAFT PATCH and rejects publishing a DRAFT whose saved closeAt has passed (400 naming closeAt)', async () => {
    const owner1 = await createUser({
      email: 'owner1@example.edu',
      password: 'Password123!',
      role: 'SURVEY_OWNER',
    });
    const token = await loginAs(owner1.email);

    const pastClose = new Date(Date.now() - 300_000);
    const expiredDraft = await createSurveyWithQuestions(owner1.id, {
      title: 'Draft With Elapsed CloseAt',
      status: 'DRAFT',
      closeAt: pastClose,
      questions: [{ type: 'RATING', text: 'Rate it' }],
    });

    // Updating DRAFT with a past closeAt is rejected
    const badPatch = await request(app)
      .patch(`/api/v1/surveys/${expiredDraft.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ closeAt: new Date(Date.now() - 10_000).toISOString() });

    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.code).toBe('VALIDATION_ERROR');
    expect(badPatch.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'closeAt' })])
    );

    // Draft with elapsed closeAt stays DRAFT in GET and rejects publish with 400 naming closeAt
    const getDraft = await request(app)
      .get(`/api/v1/surveys/${expiredDraft.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getDraft.status).toBe(200);
    expect(getDraft.body.data.status).toBe('DRAFT');

    const pubRes = await request(app)
      .post(`/api/v1/surveys/${expiredDraft.id}/publish`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(pubRes.status).toBe(400);
    expect(pubRes.body.error.code).toBe('VALIDATION_ERROR');
    expect(pubRes.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'closeAt' })])
    );

    const dbDraft = await prisma.survey.findUnique({ where: { id: expiredDraft.id } });
    expect(dbDraft!.status).toBe('DRAFT');
    expect(dbDraft!.publishedAt).toBeNull();

    // Multi-defect draft reports title, questions, and closeAt together
    const multiDefectDraft = await createSurveyWithQuestions(owner1.id, {
      title: '',
      status: 'DRAFT',
      closeAt: pastClose,
      questions: [],
    });
    const multiPub = await request(app)
      .post(`/api/v1/surveys/${multiDefectDraft.id}/publish`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(multiPub.status).toBe(400);
    expect(multiPub.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'title' }),
        expect.objectContaining({ field: 'questions' }),
        expect.objectContaining({ field: 'closeAt' }),
      ])
    );
  });

  it('keeps survey open before closeAt and automatically treats it as CLOSED at/after closeAt across owner and respondent endpoints', async () => {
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

    // 1. Open survey with future closeAt (now < T)
    const futureClose = new Date(Date.now() + 24 * 3600_000);
    const openSurvey = await createSurveyWithQuestions(owner1.id, {
      title: 'Open Scheduled Survey',
      status: 'PUBLISHED',
      closeAt: futureClose,
      questions: [{ type: 'RATING', text: 'Rate before close' }],
    });

    const availListBefore = await request(app)
      .get('/api/v1/available-surveys')
      .set('Authorization', `Bearer ${respToken}`);
    expect(availListBefore.status).toBe(200);
    expect(availListBefore.body.data.some((s: any) => s.id === openSurvey.id)).toBe(true);

    const formBefore = await request(app)
      .get(`/api/v1/available-surveys/${openSurvey.id}`)
      .set('Authorization', `Bearer ${respToken}`);
    expect(formBefore.status).toBe(200);
    expect(formBefore.body.data.closeAt).toBe(futureClose.toISOString());

    const submitBefore = await request(app)
      .post(`/api/v1/surveys/${openSurvey.id}/responses`)
      .set('Authorization', `Bearer ${respToken}`)
      .send({ answers: [{ questionId: openSurvey.questions[0].id, rating: 4 }] });
    expect(submitBefore.status).toBe(201);

    // 2. Expired survey with stored PUBLISHED and closeAt in the past (now >= T)
    const pastClose = new Date(Date.now() - 5_000);
    const expiredSurvey = await createSurveyWithQuestions(owner1.id, {
      title: 'Expired Scheduled Survey',
      status: 'PUBLISHED',
      closeAt: pastClose,
      questions: [{ type: 'RATING', text: 'Rate after close' }],
    });

    const ownerDetail = await request(app)
      .get(`/api/v1/surveys/${expiredSurvey.id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerDetail.status).toBe(200);
    expect(ownerDetail.body.data.status).toBe('CLOSED');

    const ownerList = await request(app)
      .get('/api/v1/surveys')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerList.status).toBe(200);
    const listedExpired = ownerList.body.data.find((s: any) => s.id === expiredSurvey.id);
    expect(listedExpired?.status).toBe('CLOSED');

    const availListAfter = await request(app)
      .get('/api/v1/available-surveys')
      .set('Authorization', `Bearer ${respToken}`);
    expect(availListAfter.status).toBe(200);
    expect(availListAfter.body.data.some((s: any) => s.id === expiredSurvey.id)).toBe(false);

    const formAfter = await request(app)
      .get(`/api/v1/available-surveys/${expiredSurvey.id}`)
      .set('Authorization', `Bearer ${respToken}`);
    expect(formAfter.status).toBe(409);
    expect(formAfter.body.error.code).toBe('SURVEY_NOT_OPEN');

    const submitAfter = await request(app)
      .post(`/api/v1/surveys/${expiredSurvey.id}/responses`)
      .set('Authorization', `Bearer ${respToken}`)
      .send({ answers: [{ questionId: expiredSurvey.questions[0].id, rating: 5 }] });
    expect(submitAfter.status).toBe(409);
    expect(submitAfter.body.error.code).toBe('SURVEY_NOT_OPEN');
    expect(await prisma.response.count({ where: { surveyId: expiredSurvey.id } })).toBe(0);

    const closeAfter = await request(app)
      .post(`/api/v1/surveys/${expiredSurvey.id}/close`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(closeAfter.status).toBe(409);
    expect(closeAfter.body.error.code).toBe('INVALID_STATE_TRANSITION');

    const patchCloseAfter = await request(app)
      .patch(`/api/v1/surveys/${expiredSurvey.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ closeAt: new Date(Date.now() + 3600_000).toISOString() });
    expect(patchCloseAfter.status).toBe(409);
    expect(patchCloseAfter.body.error.code).toBe('INVALID_STATE_TRANSITION');
  });
});
