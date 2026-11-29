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
  const match = url.match(/\/my-surveys\/([0-9a-f-]+)$/i);
  return match?.[1] ?? null;
}

async function cleanupSurveyAndUsers(surveyIds: string[], userIds: string[]) {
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

test.describe('F-07 Privacy-by-Design Anonymous Survey Mode E2E', () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test('TEST-F07-01 & TEST-F07-04 (E2E): owner creates/publishes ANONYMOUS survey, respondent sees notice, submits without responseId, and views participation day only', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 4);
    const tempResp = await prisma.user.create({
      data: {
        email: `e2e-f07-resp-${suffix}@example.edu`,
        displayName: `E2E F07 Resp ${suffix}`,
        passwordHash,
        role: 'RESPONDENT',
        isActive: true,
      },
    });

    const createdSurveyIds: string[] = [];

    try {
      // 1. Owner creates and publishes an ANONYMOUS survey via UI
      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);
      await page.goto('/my-surveys/new');
      await assertNoHorizontalOverflow(page);

      const anonTitle = `E2E Anon Survey ${suffix}`;
      await page.locator('label[for="survey-mode-anonymous"]').click();
      await expect(page.locator('#survey-mode-anonymous')).toBeChecked();

      await page.fill('#survey-title', anonTitle);
      await page.fill('#survey-description', 'Anonymous course feedback E2E');
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.fill('[data-field-key="questions-0-text"]', 'Was this module helpful?');
      await page.getByRole('button', { name: 'Add option' }).click();
      await page.getByRole('button', { name: 'Add option' }).click();
      await page.fill('[data-field-key="questions-0-options-0-text"]', 'Yes');
      await page.fill('[data-field-key="questions-0-options-1-text"]', 'No');
      await page.getByRole('button', { name: 'Save draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const surveyId = extractSurveyIdFromUrl(page.url());
      expect(surveyId).toBeTruthy();
      if (surveyId) createdSurveyIds.push(surveyId);

      await expect(page.locator('h1')).toContainText(anonTitle);
      await expect(page.locator('body')).toContainText('Anonymous');
      await page.getByRole('button', { name: 'Publish' }).click();
      await expect(page.getByRole('status')).toContainText('Survey published.');
      await assertNoHorizontalOverflow(page);

      // Verify Anonymous badge on /my-surveys
      await page.goto('/my-surveys');
      const isDesktopOrTablet = (page.viewportSize()?.width ?? 1280) >= 768;
      if (isDesktopOrTablet) {
        await expect(page.locator('tbody tr', { hasText: anonTitle })).toContainText('Anonymous');
      } else {
        await expect(page.locator('ul li', { hasText: anonTitle })).toContainText('Anonymous');
      }
      await assertNoHorizontalOverflow(page);

      // 2. Synthetic respondent browses /available, verifies notice above Submit, submits
      await logoutViaStorage(page);
      await loginAs(page, tempResp.email, /\/available$/);

      const answerLink = page.locator(`a[href="/available/${surveyId!}"]`);
      const surveyCard = page.locator('div.bg-white', { has: answerLink });
      await expect(surveyCard).toContainText(anonTitle);
      await expect(surveyCard).toContainText('Anonymous');
      await assertNoHorizontalOverflow(page);

      await answerLink.click();
      await expect(page).toHaveURL(new RegExp(`/available/${surveyId!}$`));

      const anonNoticeText =
        'Anonymous survey: your answers are stored with no link to your identity. Results are visible to the owner only after the survey closes.';
      const noticeLocator = page.locator(`text=${anonNoticeText}`);
      const submitButton = page.locator('button[type="submit"]:has-text("Submit")');

      await expect(noticeLocator).toBeVisible();
      await expect(submitButton).toBeVisible();
      await expect(page.locator('body')).not.toContainText('Identified survey:');

      const noticeBox = await noticeLocator.boundingBox();
      const submitBox = await submitButton.boundingBox();
      expect(noticeBox).toBeTruthy();
      expect(submitBox).toBeTruthy();
      expect(noticeBox!.y + noticeBox!.height).toBeLessThanOrEqual(submitBox!.y);
      await assertNoHorizontalOverflow(page);

      await page.locator('label').filter({ hasText: 'Yes' }).click();
      await submitButton.click();

      // 3. Confirmation shows Bangkok date and NO response ID
      const expectedDay = calendarDay(new Date());
      await expect(page.locator('body')).toContainText(
        `Anonymous response submitted on ${expectedDay}.`
      );
      await expect(page.locator('body')).not.toContainText('Response ID:');

      const viewParticipationLink = page.locator(`a[href="/my-responses/${surveyId!}"]`);
      await expect(viewParticipationLink).toContainText('View participation');
      await viewParticipationLink.click();

      // 4. Participation-day-only view on /my-responses/:surveyId
      await expect(page).toHaveURL(new RegExp(`/my-responses/${surveyId!}$`));
      await expect(page.locator('h1')).toContainText(anonTitle);
      await expect(page.locator('body')).toContainText('Anonymous');
      await expect(page.locator('body')).toContainText(
        `You participated on ${expectedDay} (Asia/Bangkok). Answers to anonymous surveys are stored without respondent identity and cannot be retrieved.`
      );
      await expect(page.locator('body')).not.toContainText('Recorded Answers');
      await expect(page.locator('body')).not.toContainText('Response ID:');
      await assertNoHorizontalOverflow(page);

      // 5. /my-responses lists anonymous participation without answers
      await page.goto('/my-responses');
      const myRespCard = page.locator(`a[href="/my-responses/${surveyId!}"]`);
      await expect(myRespCard).toContainText(anonTitle);
      await expect(myRespCard).toContainText('Anonymous');
      await expect(myRespCard).toContainText('Participated — answers not linked (anonymous)');
      await assertNoHorizontalOverflow(page);
    } finally {
      await cleanupSurveyAndUsers(createdSurveyIds, [tempResp.id]);
    }
  });

  test('TEST-F07-05 (E2E): owner sees SURVEY_OPEN suppression while open (>= 5 responses), then full unlinked aggregates after close', async ({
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
            email: `e2e-f07-05-r${idx}-${suffix}@example.edu`,
            displayName: `Hidden Anon Name ${idx} ${suffix}`,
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
        title: `E2E Anon Release ${suffix}`,
        description: 'Open vs closed anonymous summary.',
        mode: 'ANONYMOUS',
        status: 'PUBLISHED',
        eligibility: 'ALL',
        publishedAt: new Date('2025-01-01T00:00:00.000Z'),
        questions: {
          create: [
            {
              position: 1,
              type: 'SINGLE_CHOICE',
              text: 'How was the lab workload?',
              required: true,
              options: {
                create: [
                  { position: 1, text: 'Too light' },
                  { position: 2, text: 'About right' },
                  { position: 3, text: 'Too heavy' },
                ],
              },
            },
            {
              position: 2,
              type: 'RATING',
              text: 'Rate the course overall',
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
      const [q1, q2] = survey.questions;
      const optRight = q1.options[1];
      const optHeavy = q1.options[2];
      const dayDate = new Date(`${calendarDay(new Date())}T00:00:00.000Z`);

      const payloads = [
        { respondentId: respondents[0].id, optionId: optRight.id, ratingValue: 4 },
        { respondentId: respondents[1].id, optionId: optRight.id, ratingValue: 4 },
        { respondentId: respondents[2].id, optionId: optRight.id, ratingValue: 5 },
        { respondentId: respondents[3].id, optionId: optHeavy.id, ratingValue: 5 },
        { respondentId: respondents[4].id, optionId: optHeavy.id, ratingValue: 5 },
      ];

      for (const item of payloads) {
        await prisma.$transaction(async (tx) => {
          await tx.participation.create({
            data: {
              surveyId: survey.id,
              respondentId: item.respondentId,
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
                    questionId: q1.id,
                    selections: { create: [{ optionId: item.optionId }] },
                  },
                  {
                    questionId: q2.id,
                    ratingValue: item.ratingValue,
                  },
                ],
              },
            },
          });
        });
      }

      // 1. Open anonymous summary with 5 responses shows SURVEY_OPEN banner
      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);
      await page.goto(`/my-surveys/${survey.id}/summary`);

      await expect(page.locator('h1')).toContainText(survey.title);
      await expect(page.locator('body')).toContainText('Anonymous');
      await expect(page.locator('body')).toContainText('Total responses: 5');
      await expect(page.locator('body')).toContainText(
        'Results are hidden while this anonymous survey is open. Close the survey to view results once enough responses are collected.'
      );
      await expect(page.locator('body')).not.toContainText('How was the lab workload?');
      await assertNoHorizontalOverflow(page);

      // 2. Owner closes survey via UI dialog
      await page.goto(`/my-surveys/${survey.id}`);
      await page.getByRole('button', { name: 'Close survey' }).click();
      const dialog = page.locator('dialog');
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Close survey' }).click();
      await expect(page.getByRole('status')).toContainText('Survey closed.');

      // 3. Summary now releases full aggregates with zero respondent identity
      await page.getByRole('link', { name: 'View summary' }).click();
      await expect(page).toHaveURL(new RegExp(`/my-surveys/${survey.id}/summary$`));

      await expect(page.locator('body')).toContainText('Closed');
      await expect(page.locator('body')).toContainText('Total responses: 5');
      await expect(page.locator('body')).toContainText('About right — 3 (60.0%)');
      await expect(page.locator('body')).toContainText('Too heavy — 2 (40.0%)');
      await expect(page.locator('body')).toContainText('Average 4.60 from 5 answers');

      for (const r of respondents) {
        await expect(page.locator('body')).not.toContainText(r.email);
        await expect(page.locator('body')).not.toContainText(r.displayName);
      }
      await assertNoHorizontalOverflow(page);
    } finally {
      await cleanupSurveyAndUsers([survey.id], userIds);
    }
  });

  test('TEST-F07-06 (E2E): owner sees BELOW_THRESHOLD banner on closed ANONYMOUS survey with 4 responses', async ({
    page,
  }, testInfo) => {
    const owner1 = await prisma.user.findUnique({ where: { email: 'owner1@example.edu' } });
    expect(owner1).toBeTruthy();

    const suffix = `${testInfo.project.name}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 4);
    const respondents = await Promise.all(
      [1, 2, 3, 4].map((idx) =>
        prisma.user.create({
          data: {
            email: `e2e-f07-06-r${idx}-${suffix}@example.edu`,
            displayName: `Threshold Resp ${idx}`,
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
        title: `E2E Anon Small Group ${suffix}`,
        description: 'Closed below threshold.',
        mode: 'ANONYMOUS',
        status: 'CLOSED',
        eligibility: 'ALL',
        publishedAt: new Date('2025-01-01T00:00:00.000Z'),
        closedAt: new Date('2025-01-02T00:00:00.000Z'),
        questions: {
          create: [
            {
              position: 1,
              type: 'RATING',
              text: 'Hidden rating question',
              required: true,
            },
          ],
        },
      },
      include: {
        questions: { orderBy: { position: 'asc' } },
      },
    });

    const userIds = respondents.map((u) => u.id);

    try {
      const q1 = survey.questions[0];
      const dayDate = new Date(`${calendarDay(new Date())}T00:00:00.000Z`);

      for (const r of respondents) {
        await prisma.$transaction(async (tx) => {
          await tx.participation.create({
            data: {
              surveyId: survey.id,
              respondentId: r.id,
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
                create: [{ questionId: q1.id, ratingValue: 5 }],
              },
            },
          });
        });
      }

      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);
      await page.goto(`/my-surveys/${survey.id}/summary`);

      await expect(page.locator('h1')).toContainText(survey.title);
      await expect(page.locator('body')).toContainText('Closed');
      await expect(page.locator('body')).toContainText('Anonymous');
      await expect(page.locator('body')).toContainText('Total responses: 4');
      await expect(page.locator('body')).toContainText(
        'Results are hidden because fewer than 5 responses were collected (small-group privacy protection).'
      );
      await expect(page.locator('body')).not.toContainText('Hidden rating question');
      await assertNoHorizontalOverflow(page);
    } finally {
      await cleanupSurveyAndUsers([survey.id], userIds);
    }
  });
});
