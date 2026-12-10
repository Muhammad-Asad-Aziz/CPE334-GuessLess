import { test, expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { prisma } from '../../src/lib/prisma';
import { calendarDay } from '../../src/domain/calendarDay';

const SEED_PASSWORD = process.env.SEED_PASSWORD || 'change-me-seed-password';

async function loginViaUi(page: Page, email: string, expectedUrlPattern: RegExp) {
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

async function waitForLoadingSpinnersToClear(page: Page) {
  await expect(
    page.locator('[role="status"][aria-label*="Loading"], .animate-spin')
  )
    .toHaveCount(0, { timeout: 10000 })
    .catch(() => {
      // Fallback if page has no spinner locator
    });
}

async function expectZeroSeriousOrCriticalA11yViolations(page: Page, screenName: string) {
  await waitForLoadingSpinnersToClear(page);

  const results = await new AxeBuilder({ page }).analyze();
  const seriousOrCritical = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical'
  );

  const diagnosticMessage =
    seriousOrCritical.length === 0
      ? ''
      : `[${screenName}] Serious/Critical axe-core violations:\n` +
        seriousOrCritical
          .map((v) => {
            const nodes = v.nodes
              .map((n) => `    - target: ${JSON.stringify(n.target)}\n      html: ${n.html}`)
              .join('\n');
            return `  * [${v.impact}] ${v.id}: ${v.help} (${v.helpUrl})\n${nodes}`;
          })
          .join('\n');

  expect(seriousOrCritical, diagnosticMessage).toEqual([]);
}

async function isLocatorFocused(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => document.activeElement === el);
}

async function tabUntilFocused(page: Page, targetLocator: Locator, maxTabs = 80) {
  for (let i = 0; i < maxTabs; i++) {
    if (await isLocatorFocused(targetLocator)) {
      return;
    }
    await page.keyboard.press('Tab');
  }
  const focusedAfterLoop = await isLocatorFocused(targetLocator);
  expect(
    focusedAfterLoop,
    `Target element did not receive keyboard focus within ${maxTabs} Tab presses`
  ).toBe(true);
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
    const userResponses = await prisma.response.findMany({
      where: { respondentId: { in: userIds } },
      select: { id: true },
    });
    const userResponseIds = userResponses.map((r) => r.id);
    if (userResponseIds.length > 0) {
      await prisma.answerSelection.deleteMany({
        where: { answer: { responseId: { in: userResponseIds } } },
      });
      await prisma.answer.deleteMany({
        where: { responseId: { in: userResponseIds } },
      });
      await prisma.response.deleteMany({
        where: { id: { in: userResponseIds } },
      });
    }
    await prisma.participation.deleteMany({ where: { respondentId: { in: userIds } } });
    await prisma.surveyEligibility.deleteMany({ where: { respondentId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

test.describe('TEST-NFR-12 Accessibility Audit & Keyboard-Only Journey', () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test('axe-core audit finds 0 serious/critical violations across all 14 Sprint 1-3 screens', async ({
    page,
  }, testInfo) => {
    const owner1 = await prisma.user.findUnique({ where: { email: 'owner1@example.edu' } });
    expect(owner1, 'Seeded owner1@example.edu missing; run npm run seed first.').toBeTruthy();

    const suffix = `${testInfo.project.name}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 4);

    const tempResp = await prisma.user.create({
      data: {
        email: `e2e-a11y-resp-${suffix}@example.edu`,
        displayName: `A11y Check Resp ${suffix}`,
        passwordHash,
        role: 'RESPONDENT',
        isActive: true,
      },
    });

    const publishedSurvey = await prisma.survey.create({
      data: {
        ownerId: owner1!.id,
        title: `E2E A11y Published ${suffix}`,
        description: 'Published survey covering all 4 question types for accessibility audit.',
        mode: 'IDENTIFIED',
        status: 'PUBLISHED',
        eligibility: 'ALL',
        publishedAt: new Date(),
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
              type: 'MULTIPLE_CHOICE',
              text: 'Which sessions were helpful?',
              required: true,
              options: {
                create: [
                  { position: 1, text: 'Lectures' },
                  { position: 2, text: 'Labs' },
                  { position: 3, text: 'Office hours' },
                ],
              },
            },
            {
              position: 3,
              type: 'RATING',
              text: 'Rate the course overall',
              required: true,
            },
            {
              position: 4,
              type: 'FREE_TEXT',
              text: 'Any additional comments?',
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

    const draftSurvey = await prisma.survey.create({
      data: {
        ownerId: owner1!.id,
        title: `E2E A11y Draft ${suffix}`,
        description: 'Draft survey for owner detail, edit, and eligibility audit.',
        mode: 'IDENTIFIED',
        status: 'DRAFT',
        eligibility: 'ALL',
        questions: {
          create: [
            {
              position: 1,
              type: 'SINGLE_CHOICE',
              text: 'Draft choice question',
              required: true,
              options: {
                create: [
                  { position: 1, text: 'Option 1' },
                  { position: 2, text: 'Option 2' },
                ],
              },
            },
          ],
        },
      },
    });

    const createdSurveyIds = [publishedSurvey.id, draftSurvey.id];
    const createdUserIds = [tempResp.id];

    try {
      // 1. /login (public)
      await page.goto('/login');
      await expect(page.locator('h1')).toContainText('Sign in to GuessLess');
      await expectZeroSeriousOrCriticalA11yViolations(page, '01-/login');

      // 2. /available (Respondent)
      await loginViaUi(page, tempResp.email, /\/available$/);
      await expect(page.locator('h1')).toContainText('Available Surveys');
      await expect(page.locator('body')).toContainText(publishedSurvey.title);
      await expectZeroSeriousOrCriticalA11yViolations(page, '02-/available');

      // 3. /available/:surveyId (Respondent — open form with all 4 question types)
      await page.goto(`/available/${publishedSurvey.id}`);
      await expect(page.locator('h1')).toContainText(publishedSurvey.title);
      await expect(page.locator('button[type="submit"]:has-text("Submit")')).toBeVisible();
      await expectZeroSeriousOrCriticalA11yViolations(page, '03-/available/:surveyId');

      // Seed 1 response + participation for tempResp on publishedSurvey via Prisma
      const [q1, q2, q3, q4] = publishedSurvey.questions;
      const submittedAt = new Date();
      const dayDate = new Date(`${calendarDay(submittedAt)}T00:00:00.000Z`);

      const createdResponse = await prisma.$transaction(async (tx) => {
        await tx.participation.create({
          data: {
            surveyId: publishedSurvey.id,
            respondentId: tempResp.id,
            participatedDay: dayDate,
          },
        });
        return tx.response.create({
          data: {
            surveyId: publishedSurvey.id,
            mode: 'IDENTIFIED',
            respondentId: tempResp.id,
            submittedDay: dayDate,
            submittedAt,
            answers: {
              create: [
                {
                  questionId: q1.id,
                  selections: { create: [{ optionId: q1.options[1].id }] },
                },
                {
                  questionId: q2.id,
                  selections: {
                    create: [{ optionId: q2.options[0].id }, { optionId: q2.options[1].id }],
                  },
                },
                {
                  questionId: q3.id,
                  ratingValue: 4,
                },
                {
                  questionId: q4.id,
                  textValue: 'Great hands-on labs!',
                },
              ],
            },
          },
          select: { id: true },
        });
      });

      // 4. /my-responses (Respondent — populated)
      await page.goto('/my-responses');
      await expect(page.locator('h1')).toContainText('My Submissions');
      await expect(page.locator('body')).toContainText(publishedSurvey.title);
      await expectZeroSeriousOrCriticalA11yViolations(page, '04-/my-responses');

      // 5. /my-responses/:surveyId (Respondent — submitted response detail)
      await page.goto(`/my-responses/${publishedSurvey.id}`);
      await expect(page.locator('h1')).toContainText(publishedSurvey.title);
      await expect(page.locator('body')).toContainText('Recorded Answers');
      await expectZeroSeriousOrCriticalA11yViolations(page, '05-/my-responses/:surveyId');

      // 6. /my-surveys (Owner)
      await logoutViaStorage(page);
      await loginViaUi(page, 'owner1@example.edu', /\/my-surveys$/);
      await expect(page.locator('h1')).toContainText('My Surveys');
      await expect(page.locator('body')).toContainText(publishedSurvey.title);
      await expectZeroSeriousOrCriticalA11yViolations(page, '06-/my-surveys');

      // 7. /my-surveys/new (Owner — with added question & options expanded)
      await page.goto('/my-surveys/new');
      await expect(page.locator('h1')).toContainText('Create Survey');
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.getByRole('button', { name: 'Add option' }).click();
      await page.getByRole('button', { name: 'Add option' }).click();
      await expectZeroSeriousOrCriticalA11yViolations(page, '07-/my-surveys/new');

      // 8. /my-surveys/:surveyId (Owner — draft detail)
      await page.goto(`/my-surveys/${draftSurvey.id}`);
      await expect(page.locator('h1')).toContainText(draftSurvey.title);
      await expect(page.getByRole('button', { name: 'Publish' })).toBeVisible();
      await expectZeroSeriousOrCriticalA11yViolations(page, '08-/my-surveys/:surveyId');

      // 9. /my-surveys/:surveyId/edit (Owner — draft editor)
      await page.goto(`/my-surveys/${draftSurvey.id}/edit`);
      await expect(page.locator('h1')).toContainText('Edit Survey');
      await expect(page.locator('#edit-survey-title')).toHaveValue(draftSurvey.title);
      await expectZeroSeriousOrCriticalA11yViolations(page, '09-/my-surveys/:surveyId/edit');

      // 10. /my-surveys/:surveyId/eligibility (Owner — Selected respondents expanded)
      await page.goto(`/my-surveys/${draftSurvey.id}/eligibility`);
      await expect(page.locator('h1')).toContainText('Manage Eligibility');
      await page.getByLabel('Selected respondents').check();
      await expectZeroSeriousOrCriticalA11yViolations(page, '10-/my-surveys/:surveyId/eligibility');

      // 11. /my-surveys/:surveyId/summary (Owner — populated summary)
      await page.goto(`/my-surveys/${publishedSurvey.id}/summary`);
      await expect(page.locator('h1')).toContainText(publishedSurvey.title);
      await expect(page.locator('body')).toContainText('Total responses: 1');
      await expectZeroSeriousOrCriticalA11yViolations(page, '11-/my-surveys/:surveyId/summary');

      // 12. /my-surveys/:surveyId/responses (Owner — individual responses list)
      await page.goto(`/my-surveys/${publishedSurvey.id}/responses`);
      await expect(page.locator('h1')).toContainText('Individual Responses');
      await expect(page.locator('body')).toContainText(tempResp.displayName);
      await expectZeroSeriousOrCriticalA11yViolations(page, '12-/my-surveys/:surveyId/responses');

      // 13. /my-surveys/:surveyId/responses/:responseId (Owner — individual response detail)
      await page.goto(`/my-surveys/${publishedSurvey.id}/responses/${createdResponse.id}`);
      await expect(page.locator('h1')).toContainText(tempResp.displayName);
      await expect(page.locator('body')).toContainText('Submitted Answers');
      await expectZeroSeriousOrCriticalA11yViolations(
        page,
        '13-/my-surveys/:surveyId/responses/:responseId'
      );

      // 14. /admin/users (Administrator)
      await logoutViaStorage(page);
      await loginViaUi(page, 'admin1@example.edu', /\/admin\/users$/);
      await expect(page.locator('h1')).toContainText('User Accounts');
      await expect(page.locator('body')).toContainText('owner1@example.edu');
      await expectZeroSeriousOrCriticalA11yViolations(page, '14-/admin/users');
    } finally {
      await cleanupSurveysAndUsers(createdSurveyIds, createdUserIds);
    }
  });

  test('keyboard-only respondent journey logs in and submits a survey through confirmation with zero mouse clicks', async ({
    page,
  }, testInfo) => {
    const owner1 = await prisma.user.findUnique({ where: { email: 'owner1@example.edu' } });
    expect(owner1, 'Seeded owner1@example.edu missing; run npm run seed first.').toBeTruthy();

    const suffix = `${testInfo.project.name}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 4);

    const tempResp = await prisma.user.create({
      data: {
        email: `e2e-kbd-resp-${suffix}@example.edu`,
        displayName: `Keyboard Resp ${suffix}`,
        passwordHash,
        role: 'RESPONDENT',
        isActive: true,
      },
    });

    const survey = await prisma.survey.create({
      data: {
        ownerId: owner1!.id,
        title: `E2E Keyboard Journey ${suffix}`,
        description: 'Keyboard-only submission test survey.',
        mode: 'IDENTIFIED',
        status: 'PUBLISHED',
        eligibility: 'ALL',
        publishedAt: new Date(),
        questions: {
          create: [
            {
              position: 1,
              type: 'SINGLE_CHOICE',
              text: 'How was the pace?',
              required: true,
              options: {
                create: [
                  { position: 1, text: 'Too slow' },
                  { position: 2, text: 'About right' },
                  { position: 3, text: 'Too fast' },
                ],
              },
            },
            {
              position: 2,
              type: 'MULTIPLE_CHOICE',
              text: 'Which materials did you use?',
              required: true,
              options: {
                create: [
                  { position: 1, text: 'Slides' },
                  { position: 2, text: 'Workbook' },
                ],
              },
            },
            {
              position: 3,
              type: 'RATING',
              text: 'Overall rating',
              required: true,
            },
            {
              position: 4,
              type: 'FREE_TEXT',
              text: 'Additional feedback',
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

    const [q1, q2, q3, q4] = survey.questions;

    try {
      // 1. Navigate to /login and verify Tab + Shift+Tab navigation across fields
      await page.goto('/login');
      await expect(page.locator('h1')).toContainText('Sign in to GuessLess');

      const emailInput = page.locator('#email');
      const passwordInput = page.locator('#password');
      const loginButton = page.locator('button[type="submit"]');

      await tabUntilFocused(page, emailInput);
      await page.keyboard.press('Tab');
      expect(await isLocatorFocused(passwordInput)).toBe(true);
      await page.keyboard.press('Shift+Tab');
      expect(await isLocatorFocused(emailInput)).toBe(true);

      await page.keyboard.type(tempResp.email);
      await page.keyboard.press('Tab');
      expect(await isLocatorFocused(passwordInput)).toBe(true);
      await page.keyboard.type(SEED_PASSWORD);
      await page.keyboard.press('Tab');
      expect(await isLocatorFocused(loginButton)).toBe(true);
      await page.keyboard.press('Enter');

      await expect(page).toHaveURL(/\/available$/);
      await expect(page.locator('body')).toContainText(survey.title);

      // 2. Tab to the synthetic survey's Answer Survey link and open via Enter
      const answerLink = page.locator(`a[href="/available/${survey.id}"]`);
      await expect(answerLink).toBeVisible();
      await tabUntilFocused(page, answerLink);
      await page.keyboard.press('Enter');

      await expect(page).toHaveURL(new RegExp(`/available/${survey.id}$`));
      await expect(page.locator('h1')).toContainText(survey.title);

      // 3. Q1 SINGLE_CHOICE: Tab to radio group, Space to select option 1, ArrowDown to option 2 ("About right")
      const q1FirstRadio = page.locator(`input[type="radio"][name="question-${q1.id}"]`).first();
      const q1SecondRadio = page.locator(`input[type="radio"][name="question-${q1.id}"]`).nth(1);
      await tabUntilFocused(page, q1FirstRadio);
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowDown');
      await expect(q1SecondRadio).toBeChecked();

      // 4. Q2 MULTIPLE_CHOICE: Tab to checkbox, Space to check
      const q2FirstCheckbox = page.locator(`input[type="checkbox"][name="question-${q2.id}"]`).first();
      await tabUntilFocused(page, q2FirstCheckbox);
      await page.keyboard.press('Space');
      await expect(q2FirstCheckbox).toBeChecked();

      // 5. Q3 RATING: Tab to rating radio group, Space (1), ArrowRight x3 -> 4
      const q3FirstRadio = page.locator(`input[type="radio"][name="question-${q3.id}"]`).first();
      const q3FourthRadio = page.locator(`input[type="radio"][name="question-${q3.id}"]`).nth(3);
      await tabUntilFocused(page, q3FirstRadio);
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect(q3FourthRadio).toBeChecked();

      // 6. Q4 FREE_TEXT: Tab to textarea and type feedback
      const q4Textarea = page.locator(`#question-text-${q4.id}`);
      await tabUntilFocused(page, q4Textarea);
      await page.keyboard.type('Keyboard-only feedback submission');
      await expect(q4Textarea).toHaveValue('Keyboard-only feedback submission');

      // 7. Tab to Submit button and submit via Enter
      const submitButton = page.locator('button[type="submit"]:has-text("Submit")');
      await tabUntilFocused(page, submitButton);
      await page.keyboard.press('Enter');

      // 8. Verify confirmation screen and navigate to /my-responses/:id via keyboard
      await expect(page.locator('body')).toContainText('Response submitted on');
      const viewSubmissionLink = page.locator(`a[href="/my-responses/${survey.id}"]`);
      await expect(viewSubmissionLink).toBeVisible();
      await tabUntilFocused(page, viewSubmissionLink);
      await page.keyboard.press('Enter');

      await expect(page).toHaveURL(new RegExp(`/my-responses/${survey.id}$`));
      await expect(page.locator('h1')).toContainText(survey.title);
      await expect(page.locator('body')).toContainText('About right');
      await expect(page.locator('body')).toContainText('Slides');
      await expect(page.locator('body')).toContainText('4');
      await expect(page.locator('body')).toContainText('Keyboard-only feedback submission');
    } finally {
      await cleanupSurveysAndUsers([survey.id], [tempResp.id]);
    }
  });
});
