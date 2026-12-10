import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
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

/**
 * Minimal RFC 4180 CSV parser for verifying exported CSV structure and formula-injection escaping.
 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  const normalized = text.replace(/\r\n/g, '\n');
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell);
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows;
}

async function seedExportResponse(params: {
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

describe('F-08 CSV Export Integration Tests (TEST-F08-04, AC-F08-04, FR-20)', () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  it('exports IDENTIFIED individual responses CSV with RFC 4180 quoting, Thai UTF-8, formula escaping, and date filtering', async () => {
    const owner1 = await createUser({
      email: 'owner1-f08-exp1@example.edu',
      password: 'Password123!',
      role: 'SURVEY_OWNER',
    });
    const resp1 = await createUser({
      email: 'resp1-f08-exp1@example.edu',
      displayName: '=Alice, "Smith"',
      password: 'Password123!',
      role: 'RESPONDENT',
    });
    const resp2 = await createUser({
      email: 'resp2-f08-exp1@example.edu',
      displayName: 'Bob Somchai',
      password: 'Password123!',
      role: 'RESPONDENT',
    });

    const survey = await createSurvey(owner1.id, {
      title: 'Identified Export Survey',
      mode: 'IDENTIFIED',
      status: 'PUBLISHED',
    });
    const q1 = await createQuestion(survey.id, {
      position: 1,
      type: 'SINGLE_CHOICE',
      text: 'Language, preferred?',
      required: true,
    });
    const o1a = await createOption(q1.id, { position: 1, text: 'Thai (ไทย)' });
    const o1b = await createOption(q1.id, { position: 2, text: 'English' });
    const q2 = await createQuestion(survey.id, {
      position: 2,
      type: 'MULTIPLE_CHOICE',
      text: 'Topics covered',
      required: false,
    });
    const o2a = await createOption(q2.id, { position: 1, text: 'Design' });
    const o2b = await createOption(q2.id, { position: 2, text: 'Testing' });
    const q3 = await createQuestion(survey.id, {
      position: 3,
      type: 'RATING',
      text: 'Rating',
      required: true,
    });
    const q4 = await createQuestion(survey.id, {
      position: 4,
      type: 'FREE_TEXT',
      text: 'Feedback',
      required: false,
    });

    // 2026-11-28 Bangkok
    const r1 = await seedExportResponse({
      surveyId: survey.id,
      mode: 'IDENTIFIED',
      respondentId: resp1.id,
      submittedAt: new Date('2026-11-28T10:00:00.000Z'),
      selectionsByQuestion: [
        { questionId: q1.id, optionIds: [o1a.id] },
        { questionId: q2.id, optionIds: [o2a.id, o2b.id] },
      ],
      ratingsByQuestion: [{ questionId: q3.id, ratingValue: 5 }],
      textsByQuestion: [{ questionId: q4.id, textValue: '=SUM(1,2)' }],
    });

    // 2026-11-29 Bangkok (formula prefix +, -, @, newline, Thai)
    const r2 = await seedExportResponse({
      surveyId: survey.id,
      mode: 'IDENTIFIED',
      respondentId: resp2.id,
      submittedAt: new Date('2026-11-28T18:00:00.000Z'), // 2026-11-29 01:00 Bangkok
      selectionsByQuestion: [{ questionId: q1.id, optionIds: [o1b.id] }],
      ratingsByQuestion: [{ questionId: q3.id, ratingValue: 4 }],
      textsByQuestion: [{ questionId: q4.id, textValue: '+cmd("calc")\nดีมาก' }],
    });

    const ownerToken = await loginAs(owner1.email);

    const res = await request(app)
      .get(`/api/v1/surveys/${survey.id}/export?format=csv&scope=responses`)
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv.*charset=utf-8/i);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="survey-${survey.id}-responses.csv"`
    );

    const rows = parseCsv(res.text);
    expect(rows[0]).toEqual([
      'responseId',
      'respondentDisplayName',
      'submittedAt',
      'Q1: Language, preferred?',
      'Q2: Topics covered',
      'Q3: Rating',
      'Q4: Feedback',
    ]);
    expect(rows).toHaveLength(3);

    // Ordered newest first (r2 then r1)
    expect(rows[1][0]).toBe(r2.id);
    expect(rows[1][1]).toBe('Bob Somchai');
    expect(rows[1][2]).toContain('2026-11-29');
    expect(rows[1][3]).toBe('English');
    expect(rows[1][4]).toBe('');
    expect(rows[1][5]).toBe('4');
    expect(rows[1][6]).toBe("'+cmd(\"calc\")\nดีมาก");

    expect(rows[2][0]).toBe(r1.id);
    expect(rows[2][1]).toBe("'=Alice, \"Smith\"");
    expect(rows[2][2]).toContain('2026-11-28');
    expect(rows[2][3]).toBe('Thai (ไทย)');
    expect(rows[2][4]).toBe('Design; Testing');
    expect(rows[2][5]).toBe('5');
    expect(rows[2][6]).toBe("'=SUM(1,2)");

    // Date-filtered individual responses export (2026-11-29 only)
    const filteredRes = await request(app)
      .get(`/api/v1/surveys/${survey.id}/export?format=csv&scope=responses&from=2026-11-29&to=2026-11-29`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(filteredRes.status).toBe(200);
    const filteredRows = parseCsv(filteredRes.text);
    expect(filteredRows).toHaveLength(2);
    expect(filteredRows[1][0]).toBe(r2.id);
  });

  it('exports IDENTIFIED summary CSV with formula escaping and zero respondent identity', async () => {
    const owner1 = await createUser({
      email: 'owner1-f08-exp2@example.edu',
      password: 'Password123!',
      role: 'SURVEY_OWNER',
    });
    const resp1 = await createUser({
      email: 'resp1-f08-exp2@example.edu',
      displayName: 'Hidden Display Name',
      password: 'Password123!',
      role: 'RESPONDENT',
    });

    const survey = await createSurvey(owner1.id, {
      title: 'Identified Summary Export',
      mode: 'IDENTIFIED',
      status: 'PUBLISHED',
    });
    const q1 = await createQuestion(survey.id, {
      position: 1,
      type: 'SINGLE_CHOICE',
      text: 'Choice Q',
      required: true,
    });
    const o1 = await createOption(q1.id, { position: 1, text: 'Alpha' });
    const o2 = await createOption(q1.id, { position: 2, text: '-MinusOption' });
    const q2 = await createQuestion(survey.id, {
      position: 2,
      type: 'FREE_TEXT',
      text: 'Comment Q',
      required: false,
    });

    await seedExportResponse({
      surveyId: survey.id,
      mode: 'IDENTIFIED',
      respondentId: resp1.id,
      submittedAt: new Date('2026-11-28T10:00:00.000Z'),
      selectionsByQuestion: [{ questionId: q1.id, optionIds: [o1.id] }],
      textsByQuestion: [{ questionId: q2.id, textValue: '=SUM(1,2)' }],
    });

    const ownerToken = await loginAs(owner1.email);
    const res = await request(app)
      .get(`/api/v1/surveys/${survey.id}/export?format=csv&scope=summary`)
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv.*charset=utf-8/i);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="survey-${survey.id}-summary.csv"`
    );

    const rows = parseCsv(res.text);
    expect(rows[0]).toEqual([
      'questionPosition',
      'questionType',
      'questionText',
      'answered',
      'optionOrMetric',
      'countOrValue',
      'percent',
      'freeTextAnswers',
    ]);
    expect(res.text).toContain("'-MinusOption");
    expect(res.text).toContain("'=SUM(1,2)");
    expect(res.text).not.toContain('Hidden Display Name');
    expect(res.text).not.toContain(resp1.email);
    expect(res.text).not.toContain(resp1.id);
    expect(o2.text).toBe('-MinusOption');
  });

  it('rejects ANONYMOUS scope=responses with 404 and honors BR-10, BR-11, BR-14 on ANONYMOUS scope=summary', async () => {
    const owner1 = await createUser({
      email: 'owner1-f08-exp3@example.edu',
      password: 'Password123!',
      role: 'SURVEY_OWNER',
    });
    const respondents = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        createUser({
          email: `resp${i + 1}-f08-exp3@example.edu`,
          displayName: `SecretAnonPerson${i + 1}`,
          password: 'Password123!',
          role: 'RESPONDENT',
        })
      )
    );
    const ownerToken = await loginAs(owner1.email);

    // 1. Open ANONYMOUS survey with 5 responses
    const anonSurvey = await createSurvey(owner1.id, {
      title: 'Anon Export Lifecycle Survey',
      mode: 'ANONYMOUS',
      status: 'PUBLISHED',
    });
    const q1 = await createQuestion(anonSurvey.id, {
      position: 1,
      type: 'RATING',
      text: 'Secret question while open',
      required: true,
    });
    const q2 = await createQuestion(anonSurvey.id, {
      position: 2,
      type: 'FREE_TEXT',
      text: 'Comments',
      required: true,
    });

    const unsortedTexts = ['Zebra', 'Mango', 'Apple', 'Cherry', 'Banana'];
    for (let i = 0; i < 5; i++) {
      const submittedAt =
        i < 2
          ? new Date('2026-11-28T08:00:00.000Z')
          : new Date('2026-11-29T08:00:00.000Z');
      await seedExportResponse({
        surveyId: anonSurvey.id,
        mode: 'ANONYMOUS',
        respondentId: respondents[i].id,
        submittedAt,
        ratingsByQuestion: [{ questionId: q1.id, ratingValue: 5 }],
        textsByQuestion: [{ questionId: q2.id, textValue: unsortedTexts[i] }],
      });
    }

    // scope=responses on ANONYMOUS -> 404 NOT_FOUND
    const anonRespExport = await request(app)
      .get(`/api/v1/surveys/${anonSurvey.id}/export?format=csv&scope=responses`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(anonRespExport.status).toBe(404);
    expect(anonRespExport.body.error.code).toBe('NOT_FOUND');

    // Open ANONYMOUS scope=summary -> 200 metadata-only CSV (SURVEY_OPEN)
    const openSummaryCsv = await request(app)
      .get(`/api/v1/surveys/${anonSurvey.id}/export?format=csv&scope=summary`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(openSummaryCsv.status).toBe(200);
    expect(openSummaryCsv.headers['content-type']).toMatch(/text\/csv.*charset=utf-8/i);
    const openRows = parseCsv(openSummaryCsv.text);
    expect(openRows).toEqual([
      ['surveyId', 'title', 'mode', 'status', 'totalResponses', 'suppressed', 'suppressionReason'],
      [anonSurvey.id, 'Anon Export Lifecycle Survey', 'ANONYMOUS', 'PUBLISHED', '5', 'true', 'SURVEY_OPEN'],
    ]);
    for (const forbidden of [...unsortedTexts, 'Secret question while open', '2026-11-28', 'SecretAnonPerson1']) {
      expect(openSummaryCsv.text).not.toContain(forbidden);
    }

    // Close survey -> still 404 on scope=responses
    await request(app)
      .post(`/api/v1/surveys/${anonSurvey.id}/close`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});

    const closedAnonRespExport = await request(app)
      .get(`/api/v1/surveys/${anonSurvey.id}/export?format=csv&scope=responses`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(closedAnonRespExport.status).toBe(404);
    expect(closedAnonRespExport.body.error.code).toBe('NOT_FOUND');

    // Closed ANONYMOUS >= 5 with date filter -> countsOnly CSV (totalResponses + dailyCounts only, zero question rows)
    const filteredAnonCsv = await request(app)
      .get(`/api/v1/surveys/${anonSurvey.id}/export?format=csv&scope=summary&from=2026-11-28&to=2026-11-29`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(filteredAnonCsv.status).toBe(200);
    const filteredRows = parseCsv(filteredAnonCsv.text);
    expect(filteredRows).toEqual([
      ['surveyId', 'title', 'mode', 'status', 'totalResponses', 'countsOnly', 'day', 'count'],
      [anonSurvey.id, 'Anon Export Lifecycle Survey', 'ANONYMOUS', 'CLOSED', '5', 'true', '2026-11-28', '2'],
      [anonSurvey.id, 'Anon Export Lifecycle Survey', 'ANONYMOUS', 'CLOSED', '5', 'true', '2026-11-29', '3'],
    ]);
    for (const forbidden of [...unsortedTexts, 'Secret question while open', 'SecretAnonPerson1']) {
      expect(filteredAnonCsv.text).not.toContain(forbidden);
    }

    // Closed ANONYMOUS >= 5 unfiltered -> summary CSV with zero identity & alphabetical free-text
    const releasedAnonCsv = await request(app)
      .get(`/api/v1/surveys/${anonSurvey.id}/export?format=csv&scope=summary`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(releasedAnonCsv.status).toBe(200);
    const releasedRows = parseCsv(releasedAnonCsv.text);
    expect(releasedRows[0]).toEqual([
      'questionPosition',
      'questionType',
      'questionText',
      'answered',
      'optionOrMetric',
      'countOrValue',
      'percent',
      'freeTextAnswers',
    ]);
    const freeTextRow = releasedRows.find((r) => r[1] === 'FREE_TEXT');
    expect(freeTextRow).toBeDefined();
    expect(freeTextRow![7]).toBe('Apple; Banana; Cherry; Mango; Zebra');
    for (const r of respondents) {
      expect(releasedAnonCsv.text).not.toContain(r.displayName);
      expect(releasedAnonCsv.text).not.toContain(r.email);
      expect(releasedAnonCsv.text).not.toContain(r.id);
    }

    // Closed ANONYMOUS < 5 (4 responses) -> metadata-only CSV (BELOW_THRESHOLD)
    const smallAnon = await createSurvey(owner1.id, {
      title: 'Small Anon Export',
      mode: 'ANONYMOUS',
      status: 'CLOSED',
    });
    const smallQ = await createQuestion(smallAnon.id, {
      position: 1,
      type: 'FREE_TEXT',
      text: 'Hidden Small Q',
      required: true,
    });
    for (let i = 0; i < 4; i++) {
      await seedExportResponse({
        surveyId: smallAnon.id,
        mode: 'ANONYMOUS',
        respondentId: respondents[i].id,
        submittedAt: new Date('2026-11-28T08:00:00.000Z'),
        textsByQuestion: [{ questionId: smallQ.id, textValue: `SmallSecret-${i}` }],
      });
    }

    const smallCsv = await request(app)
      .get(`/api/v1/surveys/${smallAnon.id}/export?format=csv&scope=summary`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(smallCsv.status).toBe(200);
    expect(parseCsv(smallCsv.text)).toEqual([
      ['surveyId', 'title', 'mode', 'status', 'totalResponses', 'suppressed', 'suppressionReason'],
      [smallAnon.id, 'Small Anon Export', 'ANONYMOUS', 'CLOSED', '4', 'true', 'BELOW_THRESHOLD'],
    ]);
    expect(smallCsv.text).not.toContain('SmallSecret-');
    expect(smallCsv.text).not.toContain('Hidden Small Q');
  });

  it('rejects DRAFT export with 409 SURVEY_NOT_PUBLISHED and invalid query params with 400 VALIDATION_ERROR', async () => {
    const owner1 = await createUser({
      email: 'owner1-f08-exp4@example.edu',
      password: 'Password123!',
      role: 'SURVEY_OWNER',
    });
    const draft = await createSurvey(owner1.id, {
      title: 'Draft Export Survey',
      mode: 'IDENTIFIED',
      status: 'DRAFT',
    });
    const pub = await createSurvey(owner1.id, {
      title: 'Pub Export Survey',
      mode: 'IDENTIFIED',
      status: 'PUBLISHED',
    });

    const ownerToken = await loginAs(owner1.email);

    const draftRes = await request(app)
      .get(`/api/v1/surveys/${draft.id}/export?format=csv&scope=summary`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(draftRes.status).toBe(409);
    expect(draftRes.body.error.code).toBe('SURVEY_NOT_PUBLISHED');

    const badQueryCases = [
      `/api/v1/surveys/${pub.id}/export`,
      `/api/v1/surveys/${pub.id}/export?format=xlsx`,
      `/api/v1/surveys/${pub.id}/export?format=csv&scope=all`,
      `/api/v1/surveys/${pub.id}/export?format=csv&from=2026-11-30&to=2026-11-28`,
    ];

    for (const url of badQueryCases) {
      const res = await request(app)
        .get(url)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});
