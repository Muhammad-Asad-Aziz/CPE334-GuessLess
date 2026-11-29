import { test, expect, type Page } from '@playwright/test';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { prisma } from '../../src/lib/prisma';

const SEED_PASSWORD = process.env.SEED_PASSWORD || 'change-me-seed-password';

async function loginAs(page: Page, email: string) {
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', SEED_PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/my-surveys/);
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

async function cleanupSurveys(surveyIds: string[]) {
  if (surveyIds.length === 0) return;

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

test.describe('F-02 Owner Survey Lifecycle E2E', () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test('TEST-F02-02 (E2E): create complete draft in builder and save incomplete draft', async ({
    page,
  }, testInfo) => {
    const createdSurveyIds: string[] = [];

    try {
      await loginAs(page, 'owner1@example.edu');
      await page.goto('/my-surveys/new');
      await assertNoHorizontalOverflow(page);

      const uniqueTitle = `E2E Complete Draft ${testInfo.project.name} ${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      await page.fill('#survey-title', uniqueTitle);
      await page.fill('#survey-description', 'Week 10 lab evaluation');

      // Question 1: Single choice with two options
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.fill('[data-field-key="questions-0-text"]', 'Was the lab clear?');
      await page.getByRole('button', { name: 'Add option' }).click();
      await page.getByRole('button', { name: 'Add option' }).click();
      await page.fill('[data-field-key="questions-0-options-0-text"]', 'Yes');
      await page.fill('[data-field-key="questions-0-options-1-text"]', 'No');

      // Question 2: Rating 1-5
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-1-type"]', 'RATING');
      await page.fill('[data-field-key="questions-1-text"]', 'Rate the lab');

      await page.getByRole('button', { name: 'Save draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const firstId = extractSurveyIdFromUrl(page.url());
      if (firstId) createdSurveyIds.push(firstId);

      await expect(page.getByRole('status')).toContainText('Draft saved.');
      await expect(page.locator('h1')).toContainText(uniqueTitle);
      await expect(page.locator('body')).toContainText('1. Was the lab clear?');
      await expect(page.locator('body')).toContainText('2. Rate the lab');
      await expect(page.getByRole('link', { name: 'Edit survey' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Delete draft' })).toBeVisible();
      await assertNoHorizontalOverflow(page);

      // Incomplete draft: empty title, 0 questions -> "Untitled survey" + publish fails with both checks
      await page.goto('/my-surveys/new');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const secondId = extractSurveyIdFromUrl(page.url());
      if (secondId) createdSurveyIds.push(secondId);

      await expect(page.locator('h1')).toContainText('Untitled survey');
      await expect(page.getByRole('button', { name: 'Publish' })).toBeVisible();

      await page.getByRole('button', { name: 'Publish' }).click();
      await expect(page.locator('body')).toContainText('This survey cannot be published yet:');
      await expect(page.locator('body')).toContainText('title:');
      await expect(page.locator('body')).toContainText('questions:');
    } finally {
      await cleanupSurveys(createdSurveyIds);
    }
  });

  test('TEST-F02-03 (E2E): publish complete draft from detail page', async ({
    page,
  }, testInfo) => {
    const createdSurveyIds: string[] = [];

    try {
      await loginAs(page, 'owner1@example.edu');
      const uniqueTitle = `E2E Publish Survey ${testInfo.project.name} ${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;

      await page.goto('/my-surveys/new');
      await page.fill('#survey-title', uniqueTitle);
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-0-type"]', 'RATING');
      await page.fill('[data-field-key="questions-0-text"]', 'Rate this course');
      await page.getByRole('button', { name: 'Save draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const id = extractSurveyIdFromUrl(page.url());
      if (id) createdSurveyIds.push(id);

      await expect(page.getByRole('button', { name: 'Publish' })).toBeVisible();

      await page.getByRole('button', { name: 'Publish' }).click();
      await expect(page.getByRole('status')).toContainText('Survey published.');
      await expect(page.locator('body')).toContainText('Published');
      await expect(page.getByRole('button', { name: 'Close survey' })).toBeVisible();
    } finally {
      await cleanupSurveys(createdSurveyIds);
    }
  });

  test('TEST-F02-05 (E2E): owner2 with no surveys sees empty state on /my-surveys', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 4);
    const emptyOwner = await prisma.user.create({
      data: {
        email: `e2e-f02-empty-owner-${suffix}@example.edu`,
        displayName: 'Owner Two',
        passwordHash,
        role: 'SURVEY_OWNER',
        isActive: true,
      },
    });

    try {
      await loginAs(page, emptyOwner.email);
      await assertNoHorizontalOverflow(page);
      await expect(page.locator('body')).toContainText(
        'No surveys yet. Create your first survey.'
      );
    } finally {
      await prisma.user.deleteMany({ where: { id: emptyOwner.id } });
    }
  });

  test('TEST-F02-06 (E2E): close published survey via confirmation dialog', async ({
    page,
  }, testInfo) => {
    const createdSurveyIds: string[] = [];

    try {
      await loginAs(page, 'owner1@example.edu');
      const uniqueTitle = `E2E Close Survey ${testInfo.project.name} ${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;

      // Create and publish via UI so this test is isolated across parallel viewport projects
      await page.goto('/my-surveys/new');
      await page.fill('#survey-title', uniqueTitle);
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-0-type"]', 'RATING');
      await page.fill('[data-field-key="questions-0-text"]', 'Final rating');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const id = extractSurveyIdFromUrl(page.url());
      if (id) createdSurveyIds.push(id);

      await page.getByRole('button', { name: 'Publish' }).click();
      await expect(page.getByRole('button', { name: 'Close survey' })).toBeVisible();

      await page.getByRole('button', { name: 'Close survey' }).click();

      const dialog = page.locator('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Closing is final. No new responses will be accepted.');

      await dialog.getByRole('button', { name: 'Close survey' }).click();

      await expect(page.getByRole('status')).toContainText('Survey closed.');
      await expect(page.locator('body')).toContainText('Closed');
      await expect(page.getByRole('button', { name: 'Close survey' })).toHaveCount(0);
      await assertNoHorizontalOverflow(page);
    } finally {
      await cleanupSurveys(createdSurveyIds);
    }
  });

  test('TEST-F02-10 (E2E): create capped and unlimited surveys in builder and display quota in list & detail', async ({
    page,
  }, testInfo) => {
    const createdSurveyIds: string[] = [];

    try {
      await loginAs(page, 'owner1@example.edu');
      await page.goto('/my-surveys/new');
      await assertNoHorizontalOverflow(page);

      const limitInput = page.locator('#survey-max-responses');
      await expect(limitInput).toBeVisible();

      // Invalid boundaries (0 and 1001) trigger client validation error without leaving page
      await limitInput.fill('0');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page.locator('#survey-max-responses-error')).toBeVisible();
      await expect(page).toHaveURL(/\/my-surveys\/new$/);

      await limitInput.fill('1001');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page.locator('#survey-max-responses-error')).toBeVisible();
      await expect(page).toHaveURL(/\/my-surveys\/new$/);

      // 1. Create capped survey (maxResponses = 5)
      const cappedTitle = `E2E Capped Quota ${testInfo.project.name} ${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      await page.fill('#survey-title', cappedTitle);
      await limitInput.fill('5');
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-0-type"]', 'RATING');
      await page.fill('[data-field-key="questions-0-text"]', 'Rate capped draft');
      await page.getByRole('button', { name: 'Save draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const cappedId = extractSurveyIdFromUrl(page.url());
      if (cappedId) createdSurveyIds.push(cappedId);

      await expect(page.getByRole('status')).toContainText('Draft saved.');
      await expect(page.locator('body')).toContainText('0 / 5');
      await assertNoHorizontalOverflow(page);

      // 2. Create unlimited survey (Response limit left blank)
      await page.goto('/my-surveys/new');
      const unlimTitle = `E2E Unlimited Quota ${testInfo.project.name} ${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      await page.fill('#survey-title', unlimTitle);
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-0-type"]', 'RATING');
      await page.fill('[data-field-key="questions-0-text"]', 'Rate unlimited draft');
      await page.getByRole('button', { name: 'Save draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const unlimId = extractSurveyIdFromUrl(page.url());
      if (unlimId) createdSurveyIds.push(unlimId);

      await expect(page.locator('body')).toContainText('Unlimited');
      await assertNoHorizontalOverflow(page);

      // 3. Verify both appear with expected quota display on /my-surveys
      await page.goto('/my-surveys');
      const isDesktopOrTablet = (page.viewportSize()?.width ?? 1280) >= 768;
      if (isDesktopOrTablet) {
        const cappedRow = page.locator('tbody tr', { hasText: cappedTitle });
        await expect(cappedRow).toContainText('0 / 5');
        const unlimRow = page.locator('tbody tr', { hasText: unlimTitle });
        await expect(unlimRow).toContainText('Unlimited');
      } else {
        const cappedCard = page.locator('ul li', { hasText: cappedTitle });
        await expect(cappedCard).toContainText('0 / 5');
        const unlimCard = page.locator('ul li', { hasText: unlimTitle });
        await expect(unlimCard).toContainText('Unlimited');
      }
      await assertNoHorizontalOverflow(page);
    } finally {
      await cleanupSurveys(createdSurveyIds);
    }
  });
});
