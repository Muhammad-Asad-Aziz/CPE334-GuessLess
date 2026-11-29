import { test, expect, type Page } from '@playwright/test';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { prisma } from '../../src/lib/prisma';

const SEED_PASSWORD = process.env.SEED_PASSWORD || 'change-me-seed-password';
const REPO_ROOT = path.resolve(__dirname, '../../..');
const F05_SCREENSHOTS_ROOT = path.join(REPO_ROOT, 'artifacts', 'screenshots', 'f05');

async function captureF05Screenshot(page: Page, slug: string) {
  const width = page.viewportSize()?.width ?? 1280;
  const outDir = path.join(F05_SCREENSHOTS_ROOT, `${width}px`);
  fs.mkdirSync(outDir, { recursive: true });
  await page.screenshot({
    path: path.join(outDir, `${slug}.png`),
    fullPage: true,
  });
}

async function loginAs(page: Page, email: string, expectedUrlPattern: RegExp) {
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', SEED_PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(expectedUrlPattern);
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

test.describe('F-05 Draft Edit, Delete, Schedule & Eligibility E2E', () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test('TEST-F05-01 & TEST-F05-02 & TEST-F05-03 (E2E): edit draft, delete draft, and verify post-publish lock', async ({
    page,
  }, testInfo) => {
    const createdSurveyIds: string[] = [];

    try {
      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);

      // 1. Create a draft to edit and publish
      const draftTitle = `E2E Edit Draft ${testInfo.project.name} ${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      await page.goto('/my-surveys/new');
      await page.fill('#survey-title', draftTitle);
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-0-type"]', 'RATING');
      await page.fill('[data-field-key="questions-0-text"]', 'Initial draft question');
      await page.getByRole('button', { name: 'Save draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const surveyId = extractSurveyIdFromUrl(page.url())!;
      createdSurveyIds.push(surveyId);

      // Edit draft: change title, set future closeAt, replace question
      await page.getByRole('link', { name: 'Edit survey' }).click();
      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}/edit$`));
      await assertNoHorizontalOverflow(page);

      const updatedTitle = `${draftTitle} Edited`;
      await page.fill('#edit-survey-title', updatedTitle);
      await page.fill('#edit-survey-close-at', '2027-12-10T17:00');
      await page.fill('[data-field-key="questions-0-text"]', 'Replaced draft question');
      await captureF05Screenshot(page, '01-edit-draft');
      await page.getByRole('button', { name: 'Save changes' }).click();

      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}$`));
      await expect(page.getByRole('status')).toContainText('Survey updated.');
      await expect(page.locator('h1')).toContainText(updatedTitle);
      await expect(page.locator('body')).toContainText('1. Replaced draft question');
      await expect(page.locator('body')).toContainText('2027-12-10 17:00');
      await captureF05Screenshot(page, '02-draft-updated-detail');

      // Publish and verify post-publish edit lock notice
      await page.getByRole('button', { name: 'Publish' }).click();
      await expect(page.getByRole('status')).toContainText('Survey published.');

      await page.getByRole('link', { name: 'Edit details / close date' }).click();
      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}/edit$`));
      await expect(page.locator('body')).toContainText(
        'Questions and response mode are locked after publication.'
      );
      await assertNoHorizontalOverflow(page);
      await captureF05Screenshot(page, '03-edit-published-locked');

      const finalTitle = `${updatedTitle} Published`;
      await page.fill('#edit-survey-title', finalTitle);
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}$`));
      await expect(page.locator('h1')).toContainText(finalTitle);

      // 2. Create a second draft and delete it with confirmation dialog
      await page.goto('/my-surveys/new');
      const deleteTitle = `E2E Delete Draft ${testInfo.project.name} ${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      await page.fill('#survey-title', deleteTitle);
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const deleteId = extractSurveyIdFromUrl(page.url())!;
      createdSurveyIds.push(deleteId);

      await page.getByRole('button', { name: 'Delete draft' }).click();
      const dialog = page.getByRole('dialog', { name: 'Delete draft?' });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Delete this draft permanently? This cannot be undone.');
      await captureF05Screenshot(page, '04-delete-draft-dialog');
      await dialog.getByRole('button', { name: 'Delete draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys$/);
      await expect(page.getByRole('status')).toContainText('Draft deleted.');
      await expect(page.locator('body')).not.toContainText(deleteTitle);
      await captureF05Screenshot(page, '05-draft-deleted-list');
    } finally {
      await cleanupSurveys(createdSurveyIds);
    }
  });

  test('TEST-F05-05 & TEST-F05-06 (E2E): restrict eligibility to resp1, resp2 hidden/404, resp1 submits, update to resp2 keeps resp1 history', async ({
    page,
  }, testInfo) => {
    const createdSurveyIds: string[] = [];

    try {
      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);

      const uniqueTitle = `E2E Eligibility ${testInfo.project.name} ${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      await page.goto('/my-surveys/new');
      await page.fill('#survey-title', uniqueTitle);
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.selectOption('[data-field-key="questions-0-type"]', 'RATING');
      await page.fill('[data-field-key="questions-0-text"]', 'Rate restricted survey');
      await page.getByRole('button', { name: 'Save draft' }).click();

      await expect(page).toHaveURL(/\/my-surveys\/[0-9a-f-]+$/);
      const surveyId = extractSurveyIdFromUrl(page.url())!;
      createdSurveyIds.push(surveyId);

      await page.getByRole('button', { name: 'Publish' }).click();
      await expect(page.getByRole('status')).toContainText('Survey published.');

      // Restrict eligibility to resp1 only
      await page.getByRole('link', { name: 'Manage eligibility' }).click();
      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}/eligibility$`));
      await assertNoHorizontalOverflow(page);

      await page.getByLabel('Selected respondents').check();
      await page.getByLabel(/resp1@example\.edu/).check();
      await captureF05Screenshot(page, '06-eligibility-selected');
      await page.getByRole('button', { name: 'Save eligibility' }).click();

      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}$`));
      await expect(page.getByRole('status')).toContainText('Eligibility updated.');
      await expect(page.locator('body')).toContainText('Selected respondents (1)');
      await captureF05Screenshot(page, '07-detail-selected-eligibility');

      // resp2 does not see it on /available and gets Survey not found on direct URL
      await logoutViaStorage(page);
      await loginAs(page, 'resp2@example.edu', /\/available$/);
      await expect(page.locator('body')).not.toContainText(uniqueTitle);
      await page.goto(`/available/${surveyId}`);
      await expect(page.locator('body')).toContainText('Survey not found.');
      await captureF05Screenshot(page, '08-resp2-unlisted-404');

      // resp1 sees and submits
      await logoutViaStorage(page);
      await loginAs(page, 'resp1@example.edu', /\/available$/);
      await expect(page.locator('body')).toContainText(uniqueTitle);
      await page.goto(`/available/${surveyId}`);
      await page.locator('label', { hasText: '5' }).click();
      await page.getByRole('button', { name: 'Submit' }).click();
      await expect(page.locator('body')).toContainText('Response submitted on');

      // owner1 switches eligibility to resp2
      await logoutViaStorage(page);
      await loginAs(page, 'owner1@example.edu', /\/my-surveys$/);
      await page.goto(`/my-surveys/${surveyId}/eligibility`);
      await page.getByLabel(/resp1@example\.edu/).uncheck();
      await page.getByLabel(/resp2@example\.edu/).check();
      await page.getByRole('button', { name: 'Save eligibility' }).click();
      await expect(page).toHaveURL(new RegExp(`/my-surveys/${surveyId}$`));

      // resp1 still retains /my-responses access
      await logoutViaStorage(page);
      await loginAs(page, 'resp1@example.edu', /\/available$/);
      await page.goto('/my-responses');
      await expect(page.locator('body')).toContainText(uniqueTitle);
      await captureF05Screenshot(page, '09-resp1-preserved-my-responses');
    } finally {
      await cleanupSurveys(createdSurveyIds);
    }
  });
});
