import { test, expect, type Page } from '@playwright/test';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { prisma } from '../../src/lib/prisma';

const SEED_PASSWORD = process.env.SEED_PASSWORD || 'change-me-seed-password';
const REPO_ROOT = path.resolve(__dirname, '../../..');
const F09_SCREENSHOTS_ROOT = path.join(REPO_ROOT, 'artifacts', 'screenshots', 'f09');

async function captureF09Screenshot(page: Page, slug: string) {
  const width = page.viewportSize()?.width ?? 1280;
  const outDir = path.join(F09_SCREENSHOTS_ROOT, `${width}px`);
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
  const layout = await page.evaluate(() => {
    const scrollWidth = document.documentElement.scrollWidth;
    const innerWidth = window.innerWidth;
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('button, input, select, textarea, a')
    );
    const outOfBounds: Array<{ label: string; left: number; right: number }> = [];

    for (const el of candidates) {
      if (el.closest('dialog:not([open])')) continue;
      if (el.classList.contains('sr-only')) continue;
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) === 0
      ) {
        continue;
      }
      if (
        typeof el.checkVisibility === 'function' &&
        !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      if (rect.left < -0.5 || rect.right > innerWidth + 0.5) {
        outOfBounds.push({
          label: (el.getAttribute('aria-label') || el.innerText || el.tagName).trim().slice(0, 40),
          left: rect.left,
          right: rect.right,
        });
      }
    }

    return { scrollWidth, innerWidth, outOfBounds };
  });

  expect(
    layout.scrollWidth,
    `Horizontal overflow: scrollWidth=${layout.scrollWidth}, innerWidth=${layout.innerWidth}`
  ).toBeLessThanOrEqual(layout.innerWidth);
  expect(
    layout.outOfBounds,
    `Controls extend outside viewport: ${JSON.stringify(layout.outOfBounds)}`
  ).toEqual([]);
}

function getVisibleUserRow(page: Page, email: string) {
  const width = page.viewportSize()?.width ?? 1280;
  if (width >= 768) {
    return page.locator('tbody tr', { hasText: email });
  }
  return page.locator('ul[role="list"] li', { hasText: email });
}

async function findVisibleUserRow(page: Page, email: string) {
  const row = getVisibleUserRow(page, email);
  if ((await row.count()) > 0) {
    return row;
  }

  const nextButton = page.getByRole('button', { name: 'Next' });
  while ((await nextButton.count()) > 0 && (await nextButton.isEnabled())) {
    await nextButton.click();
    await expect(page.locator('h1')).toContainText('User Accounts');
    if ((await row.count()) > 0) {
      return row;
    }
  }

  return row;
}

test.describe('F-09 System Administrator Account Governance E2E', () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test('TEST-F09-01 (E2E): admin login lands on /admin/users, lists seeded accounts without passwordHash, disables self-disable, hides survey links, and passes NFR-04 responsive layout', async ({
    page,
  }) => {
    let usersApiStatus = 0;
    let usersApiBodyText = '';

    page.on('response', async (response) => {
      if (
        response.request().method() === 'GET' &&
        /\/api\/v1\/users(?:\?|$)/.test(response.url())
      ) {
        usersApiStatus = response.status();
        usersApiBodyText = await response.text().catch(() => '');
      }
    });

    await loginAs(page, 'admin1@example.edu', /\/admin\/users$/);
    await expect(page.locator('h1')).toContainText('User Accounts');

    // Verify GET /api/v1/users response never contains passwordHash or bcrypt hash strings
    expect(usersApiStatus).toBe(200);
    expect(usersApiBodyText).toBeTruthy();
    expect(usersApiBodyText).not.toContain('passwordHash');
    expect(usersApiBodyText).not.toMatch(/\$2[aby]\$\d{2}\$/);

    // Verify all 8 seeded accounts appear in the visible table/cards
    const seededEmails = [
      'owner1@example.edu',
      'owner2@example.edu',
      'resp1@example.edu',
      'resp2@example.edu',
      'resp3@example.edu',
      'resp4@example.edu',
      'resp5@example.edu',
      'admin1@example.edu',
    ];
    for (const email of seededEmails) {
      const row = await findVisibleUserRow(page, email);
      await expect(row).toBeVisible();
    }

    // Verify self-disable button is disabled with "Current account" helper label
    const adminRow = await findVisibleUserRow(page, 'admin1@example.edu');
    await expect(adminRow).toContainText('Current account');
    await expect(adminRow.getByRole('button', { name: 'Disable' })).toBeDisabled();

    // Verify zero survey/response links exist in header (BR-08)
    await expect(page.locator('header a[href="/my-surveys"]')).toHaveCount(0);
    await expect(page.locator('header a[href="/available"]')).toHaveCount(0);
    await expect(page.locator('header a[href="/my-responses"]')).toHaveCount(0);

    // Responsive check + screenshot
    await assertNoHorizontalOverflow(page);
    await captureF09Screenshot(page, '01-admin-users-list');

    // Verify / and /admin redirect to /admin/users
    await page.goto('/');
    await expect(page).toHaveURL(/\/admin\/users$/);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/users$/);

    // Verify direct PATCH /api/v1/users/:adminId { isActive: false } returns 409 INVALID_STATE_TRANSITION
    const selfDisableResult = await page.evaluate(async () => {
      const token = sessionStorage.getItem('auth_token');
      const meRes = await fetch('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const meJson = await meRes.json();
      const adminId = meJson.data.id;

      const patchRes = await fetch(`/api/v1/users/${adminId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isActive: false }),
      });
      return {
        status: patchRes.status,
        body: await patchRes.json(),
      };
    });

    expect(selfDisableResult.status).toBe(409);
    expect(selfDisableResult.body.error.code).toBe('INVALID_STATE_TRANSITION');
    expect(selfDisableResult.body.error.message).toBe('You cannot disable your own account.');
  });

  test('TEST-F09-02 (E2E): disabling a user via UI confirmation blocks existing JWT and login immediately (BR-13), and re-enabling restores login', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const tempEmail = `e2e-f09-${suffix}@example.edu`;
    const passwordHash = await bcrypt.hash(SEED_PASSWORD, 4);

    const tempUser = await prisma.user.create({
      data: {
        email: tempEmail,
        displayName: 'E2E F09 Target',
        passwordHash,
        role: 'RESPONDENT',
        isActive: true,
      },
    });

    try {
      // 1. Target respondent logs in and holds a valid JWT
      await loginAs(page, tempUser.email, /\/available$/);
      const preDisableToken = await page.evaluate(() => sessionStorage.getItem('auth_token'));
      expect(preDisableToken).toBeTruthy();

      const meBefore = await page.evaluate(async (token) => {
        const res = await fetch('/api/v1/auth/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        return res.status;
      }, preDisableToken!);
      expect(meBefore).toBe(200);

      // 2. Admin logs in and disables target user via UI confirmation modal
      await logoutViaStorage(page);
      await loginAs(page, 'admin1@example.edu', /\/admin\/users$/);
      await expect(page.locator('h1')).toContainText('User Accounts');

      const targetRow = await findVisibleUserRow(page, tempUser.email);
      await expect(targetRow).toBeVisible();
      await targetRow.getByRole('button', { name: 'Disable' }).click();

      const disableDialog = page.getByRole('dialog', { name: 'Disable user account?' });
      await expect(disableDialog).toBeVisible();
      await captureF09Screenshot(page, '02-disable-confirm-dialog');

      await disableDialog.getByRole('button', { name: 'Disable account' }).click();

      await expect(page.getByRole('status')).toContainText('Account disabled for');
      await expect(targetRow).toContainText('Disabled');
      await expect(targetRow.getByRole('button', { name: 'Enable' })).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await captureF09Screenshot(page, '03-user-disabled');

      // 3. BR-13 immediate enforcement: pre-existing JWT is rejected with 401 UNAUTHENTICATED
      const meAfterDisable = await page.evaluate(async (token) => {
        const res = await fetch('/api/v1/auth/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        return { status: res.status, body: await res.json() };
      }, preDisableToken!);
      expect(meAfterDisable.status).toBe(401);
      expect(meAfterDisable.body.error.code).toBe('UNAUTHENTICATED');

      // 4. Fresh login while disabled fails on /login UI
      await logoutViaStorage(page);
      await page.goto('/login');
      await page.fill('#email', tempUser.email);
      await page.fill('#password', SEED_PASSWORD);
      await page.click('button[type="submit"]');
      await expect(page).toHaveURL(/\/login/);
      await expect(page.locator('body')).toContainText('Email or password is incorrect.');
      await captureF09Screenshot(page, '04-disabled-login-blocked');

      // 5. Admin re-enables user via UI confirmation modal
      await loginAs(page, 'admin1@example.edu', /\/admin\/users$/);
      const disabledRow = await findVisibleUserRow(page, tempUser.email);
      await expect(disabledRow).toContainText('Disabled');
      await disabledRow.getByRole('button', { name: 'Enable' }).click();

      const enableDialog = page.getByRole('dialog', { name: 'Enable user account?' });
      await expect(enableDialog).toBeVisible();
      await enableDialog.getByRole('button', { name: 'Enable account' }).click();

      await expect(page.getByRole('status')).toContainText('Account enabled for');
      await expect(disabledRow).toContainText('Active');
      await captureF09Screenshot(page, '05-user-reenabled');

      // 6. Re-enabled user can log in again
      await logoutViaStorage(page);
      await loginAs(page, tempUser.email, /\/available$/);
    } finally {
      await prisma.user.deleteMany({ where: { id: tempUser.id } });
    }
  });
});
