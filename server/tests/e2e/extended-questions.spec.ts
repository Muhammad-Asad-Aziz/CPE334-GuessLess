import { test, expect, type Page } from '@playwright/test';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { prisma } from '../../src/lib/prisma';
import { calendarDay } from '../../src/domain/calendarDay';

const SEED_PASSWORD = process.env.SEED_PASSWORD || 'change-me-seed-password';

async function loginAs(page: Page, email: string, expectedUrl: RegExp) {
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', SEED_PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(expectedUrl);
}

async function logoutViaStorage(page: Page) {
  await page.evaluate(() => {
    sessionStorage.removeItem('auth_token');
  });
}

async function assertNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  expect(hasOverflow).toBe(false);
}

function extractSurveyIdFromUrl(url: string): string | null {
  const match = url.match(/\/my-surveys\/([0-9a-f-]+)(?:\/|$)/i);
  return match?.[1] ?? null;
}

async function cleanupSurveysAndUsers(surveyIds: string[], userIds: string[]) {
  if (surveyIds.length > 0) {
    const responses = await prisma.response.findMany({
      where: { surveyId: { in: surveyIds } },
      select: { id: true },
    });
    const responseIds = responses.map((r) => r.id);
    if (responseIds.length > 0) {
      await prisma.answerSelection.deleteMany({
        where: { answer: { responseId: { in: responseIds } } },
      });
      await prisma.answer.deleteMany({
        where: { responseId: { in: responseIds } },
      });
      await prisma.response.deleteMany({
        where: { id: { in: responseIds } },
      });
    }
    await prisma.participation.deleteMany({ where: { surveyId: { in: surveyIds } } });
    await prisma.surveyEligibility.deleteMany({ where: { surveyId: { in: surveyIds } } });
    await prisma.survey.deleteMany({ where: { id: { in: surveyIds } } });
  }
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

test.describe('F-06 Extended Question Types (MULTIPLE_CHOICE & FREE_TEXT) E2E', () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test('TEST-F06-01, TEST-F06-04 & TEST-F06-05 (E2E IDENTIFIED): create, edit, publish, validate whitespace, submit multi-select + text, view submission, and view summary', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 4);

    const [tempResp1, tempResp2] = await Promise.all([
      prisma.user.create({
        data: {
          email: `e2e-f06-r1-${suffix}@example.edu`,
          displayName: `E2E F06 Resp1 ${suffix}`,
          passwordHash,
          role: 'RESPONDENT',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `e2e-f06-r2-${suffix}@example.edu`,
          displayName: `E2E F06 Resp2 ${suffix}`,
          passwordHash,
          role: 'RESPONDENT',
          isActive: true,
        },
      }),
    ]);

    const createdSurveyIds: string[] = [];

    try {
      // 1. Owner creates a draft with MULTIPLE_CHOICE (1 option), required FREE_TEXT, and optional FREE_TEXT
      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);
      await page.goto('/my-surveys/new');
      await assertNoHorizontalOverflow(page);

      const surveyTitle = `E2E Extended Survey ${suffix}`;
      await page.fill('#survey-title', surveyTitle);
      await page.fill('#survey-description', 'Testing multiple-choice and free-text.');

      // Q1: MULTIPLE_CHOICE with 1 option initially
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-0-type"]', 'MULTIPLE_CHOICE');
      await page.fill('[data-field-key="questions-0-text"]', 'Which labs helped most?');
      await page.getByRole('button', { name: 'Add option' }).click();
      await page.fill('[data-field-key="questions-0-options-0-text"]', 'Lab 5');

      // Q2: Required FREE_TEXT
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-1-type"]', 'FREE_TEXT');
      await page.fill('[data-field-key="questions-1-text"]', 'Share key feedback');
      await expect(page.locator('body')).toContainText(
        'Respondents can enter up to 1,000 characters.'
      );

      // Q3: Optional FREE_TEXT
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-2-type"]', 'FREE_TEXT');
      await page.fill('[data-field-key="questions-2-text"]', 'Optional extra note');
      await page.getByLabel('Required').nth(2).uncheck();

      await assertNoHorizontalOverflow(page);
      await page.getByRole('button', { name: 'Save draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const surveyId = extractSurveyIdFromUrl(page.url())!;
      expect(surveyId).toBeTruthy();
      createdSurveyIds.push(surveyId);

      // 2. Attempt publish with 1 option -> rejected naming questions[0].options
      await page.getByRole('button', { name: 'Publish' }).click();
      await expect(page.getByRole('alert')).toContainText('questions[0].options');
      await expect(page.getByRole('alert')).toContainText(
        'a choice question needs at least 2 options to publish'
      );

      // 3. Edit draft to add Lab 6 & Lab 7, save, and publish
      await page.getByRole('link', { name: 'Edit survey' }).click();
      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}/edit$`));
      await assertNoHorizontalOverflow(page);

      const addOptBtn = page.getByRole('button', { name: 'Add option' });
      await addOptBtn.click();
      await addOptBtn.click();
      await page.fill('[data-field-key="questions-0-options-1-text"]', 'Lab 6');
      await page.fill('[data-field-key="questions-0-options-2-text"]', 'Lab 7');
      await page.getByRole('button', { name: 'Save changes' }).click();

      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}$`));
      await expect(page.getByRole('status')).toContainText('Survey updated.');
      await expect(page.locator('body')).toContainText('Multiple choice');
      await expect(page.locator('body')).toContainText('Free text');
      await assertNoHorizontalOverflow(page);

      await page.getByRole('button', { name: 'Publish' }).click();
      await expect(page.getByRole('status')).toContainText('Survey published.');

      // 4. Respondent 1 submits whitespace-only required free text -> rejected; then submits valid multi-select + text
      await logoutViaStorage(page);
      await loginAs(page, tempResp1.email, /\/available$/);
      await page.goto(`/available/${surveyId}`);
      await expect(page.locator('h1')).toContainText(surveyTitle);
      await assertNoHorizontalOverflow(page);

      await expect(page.locator('fieldset legend')).toContainText('Select one or more options');
      await expect(page.locator('body')).toContainText('0 / 1,000 characters');

      await page.getByLabel('Lab 5').check();
      const textareas = page.locator('textarea');
      await textareas.nth(0).fill('   ');
      await page.getByRole('button', { name: 'Submit' }).click();

      await expect(page.locator('body')).toContainText(
        'Free-text answer must contain at least 1 non-whitespace character.'
      );

      await page.getByLabel('Lab 7').check();
      await textareas.nth(0).fill('Zebra comment');
      await expect(page.locator('body')).toContainText('13 / 1,000 characters');
      await assertNoHorizontalOverflow(page);

      await page.getByRole('button', { name: 'Submit' }).click();
      await expect(page.locator('body')).toContainText('Response submitted on');

      // 5. Respondent 1 views /my-responses/:surveyId
      await page.getByRole('link', { name: 'View my submission' }).click();
      await expect(page).toHaveURL(new RegExp(`/my-responses/${surveyId}$`));
      await expect(page.locator('body')).toContainText('Lab 5');
      await expect(page.locator('body')).toContainText('Lab 7');
      await expect(page.locator('body')).toContainText('Zebra comment');
      await expect(page.locator('body')).toContainText('No answer');
      await assertNoHorizontalOverflow(page);

      // 6. Respondent 2 submits [Lab 5] + "Apple comment"
      await logoutViaStorage(page);
      await loginAs(page, tempResp2.email, /\/available$/);
      await page.goto(`/available/${surveyId}`);
      await page.getByLabel('Lab 5').check();
      await page.locator('textarea').nth(0).fill('Apple comment');
      await page.getByRole('button', { name: 'Submit' }).click();
      await expect(page.locator('body')).toContainText('Response submitted on');

      // 7. Owner inspects summary (>100% multi-choice + unlinked free-text list)
      await logoutViaStorage(page);
      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);
      await page.goto(`/my-surveys/${surveyId}/summary`);

      await expect(page.locator('h1')).toContainText(surveyTitle);
      await expect(page.locator('body')).toContainText('Total responses: 2');
      await expect(page.locator('body')).toContainText(
        'Multiple selections allowed; percentages may exceed 100%.'
      );
      await expect(page.locator('body')).toContainText('Lab 5 — 2 (100.0%)');
      await expect(page.locator('body')).toContainText('Lab 6 — 0 (0.0%)');
      await expect(page.locator('body')).toContainText('Lab 7 — 1 (50.0%)');
      await expect(page.locator('body')).toContainText('2 answers');
      await expect(page.locator('body')).toContainText('Zebra comment');
      await expect(page.locator('body')).toContainText('Apple comment');
      await expect(page.locator('body')).not.toContainText(tempResp1.email);
      await expect(page.locator('body')).not.toContainText(tempResp1.displayName);
      await expect(page.locator('body')).not.toContainText(tempResp2.email);
      await expect(page.locator('body')).not.toContainText(tempResp2.displayName);
      await assertNoHorizontalOverflow(page);
    } finally {
      await cleanupSurveysAndUsers(createdSurveyIds, [tempResp1.id, tempResp2.id]);
    }
  });

  test('TEST-F06-05 (E2E ANONYMOUS): closed ANONYMOUS survey with >= 5 responses renders multi-choice >100% and strictly alphabetical free-text answers', async ({
    page,
  }, testInfo) => {
    const owner1 = await prisma.user.findUnique({ where: { email: 'owner1@example.edu' } });
    expect(owner1).toBeTruthy();

    const suffix = `${testInfo.project.name}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 4);
    const respondents = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        prisma.user.create({
          data: {
            email: `e2e-f06-anon-${idx}-${suffix}@example.edu`,
            displayName: `Hidden F06 ${idx} ${suffix}`,
            passwordHash,
            role: 'RESPONDENT',
            isActive: true,
          },
        })
      )
    );

    const survey = await prisma.survey.create({
      data: {
        ownerId: owner1!.id,
        title: `E2E F06 Anon Alpha ${suffix}`,
        description: 'Closed anonymous extended survey.',
        mode: 'ANONYMOUS',
        status: 'CLOSED',
        eligibility: 'ALL',
        publishedAt: new Date('2025-01-01T00:00:00.000Z'),
        closedAt: new Date('2025-01-02T00:00:00.000Z'),
        questions: {
          create: [
            {
              position: 1,
              type: 'MULTIPLE_CHOICE',
              text: 'Useful workshops?',
              required: true,
              options: {
                create: [
                  { position: 1, text: 'TDD' },
                  { position: 2, text: 'Playwright' },
                ],
              },
            },
            {
              position: 2,
              type: 'FREE_TEXT',
              text: 'Workshop comments',
              required: true,
            },
          ],
        },
      },
      include: {
        questions: {
          orderBy: { position: 'asc' },
          include: { options: { orderBy: { position: 'asc' } } },
        },
      },
    });

    const userIds = respondents.map((u) => u.id);

    try {
      const [qMc, qFt] = survey.questions;
      const [optTdd, optPw] = qMc.options;
      const dayDate = new Date(`${calendarDay(new Date())}T00:00:00.000Z`);
      const nonAlphaNotes = [
        'Zebra note',
        'Mango note',
        'Apple note',
        'Cherry note',
        'Banana note',
      ];

      for (let i = 0; i < respondents.length; i++) {
        await prisma.$transaction(async (tx) => {
          await tx.participation.create({
            data: {
              surveyId: survey.id,
              respondentId: respondents[i].id,
              participatedDay: dayDate,
            },
          });
          await tx.response.create({
            data: {
              surveyId: survey.id,
              mode: 'ANONYMOUS',
              respondentId: null,
              submittedDay: dayDate,
              submittedAt: null,
              answers: {
                create: [
                  {
                    questionId: qMc.id,
                    selections: {
                      create:
                        i < 3
                          ? [{ optionId: optTdd.id }, { optionId: optPw.id }]
                          : [{ optionId: optTdd.id }],
                    },
                  },
                  {
                    questionId: qFt.id,
                    textValue: nonAlphaNotes[i],
                  },
                ],
              },
            },
          });
        });
      }

      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);
      await page.goto(`/my-surveys/${survey.id}/summary`);

      await expect(page.locator('h1')).toContainText(survey.title);
      await expect(page.locator('body')).toContainText('Total responses: 5');
      await expect(page.locator('body')).toContainText('TDD — 5 (100.0%)');
      await expect(page.locator('body')).toContainText('Playwright — 3 (60.0%)');

      const freeTextItems = page.locator('ul[aria-label="Free-text answers for question 2"] li');
      await expect(freeTextItems).toHaveCount(5);
      expect(await freeTextItems.allInnerTexts()).toEqual([
        'Apple note',
        'Banana note',
        'Cherry note',
        'Mango note',
        'Zebra note',
      ]);

      for (const r of respondents) {
        await expect(page.locator('body')).not.toContainText(r.email);
        await expect(page.locator('body')).not.toContainText(r.displayName);
      }
      await assertNoHorizontalOverflow(page);
    } finally {
      await cleanupSurveysAndUsers([survey.id], userIds);
    }
  });
});
