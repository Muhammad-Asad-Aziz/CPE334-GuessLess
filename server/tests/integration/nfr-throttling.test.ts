import type { Server } from 'http';
import { describe, it, expect, beforeEach } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';
import * as appModule from '../../src/app';
import { loadConfig } from '../../src/config/env';
import { clearDatabase } from '../helpers/db';
import { createUser } from '../helpers/factories';

type AppModuleWithFactory = typeof appModule & {
  createApp?: (options?: {
    config?: {
      LOGIN_RATE_MAX_FAILED?: number;
      LOGIN_RATE_WINDOW_SECONDS?: number;
    };
  }) => Express;
};

function buildThrottlingTestApp(): Express {
  const mod = appModule as AppModuleWithFactory;
  if (typeof mod.createApp === 'function') {
    return mod.createApp({
      config: {
        LOGIN_RATE_MAX_FAILED: 10,
        LOGIN_RATE_WINDOW_SECONDS: 2,
      },
    });
  }
  return mod.app;
}

describe('TEST-NFR-11: Login Throttling per Client IP (SR-06, AC-SR06-01, NFR-11)', () => {
  let testApp: Express;

  beforeEach(async () => {
    await clearDatabase();
    testApp = buildThrottlingTestApp();
  });

  it(
    'allows 10 failed logins, returns 429 RATE_LIMITED on 11th from IP A, allows IP B immediately, and resets IP A after window',
    async () => {
      await createUser({
        email: 'resp-throttle@example.edu',
        password: 'ValidPassword123!',
        role: 'RESPONDENT',
      });

      const ipA = '203.0.113.10';
      const ipB = '203.0.113.20';

      for (let i = 0; i < 10; i++) {
        const payload =
          i % 2 === 0
            ? { email: `unknown-${i}@example.edu`, password: 'WrongPassword123!' }
            : { email: 'resp-throttle@example.edu', password: 'WrongPassword123!' };

        const failRes = await request(testApp)
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', ipA)
          .send(payload);

        expect(failRes.status).toBe(401);
        expect(failRes.body.error.code).toBe('INVALID_CREDENTIALS');
        expect(failRes.body.error.message).toBe('Email or password is incorrect.');
      }

      const throttledRes = await request(testApp)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ipA)
        .send({
          email: 'resp-throttle@example.edu',
          password: 'ValidPassword123!',
        });

      expect(throttledRes.status).toBe(429);
      expect(throttledRes.body.error).toEqual({
        code: 'RATE_LIMITED',
        message: 'Too many failed login attempts. Please try again later.',
        requestId: expect.any(String),
      });
      expect(throttledRes.body.data).toBeUndefined();
      expect(throttledRes.headers['x-request-id']).toBe(throttledRes.body.error.requestId);
      expect(throttledRes.headers['retry-after']).toBeDefined();
      expect(
        throttledRes.headers['ratelimit-limit'] ?? throttledRes.headers['ratelimit']
      ).toBeDefined();

      const serializedThrottled = JSON.stringify(throttledRes.body);
      expect(serializedThrottled).not.toContain('resp-throttle@example.edu');
      expect(serializedThrottled).not.toContain('ValidPassword123!');

      const otherIpRes = await request(testApp)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ipB)
        .send({
          email: 'resp-throttle@example.edu',
          password: 'ValidPassword123!',
        });

      expect(otherIpRes.status).toBe(200);
      expect(typeof otherIpRes.body.data.token).toBe('string');

      await new Promise((resolve) => setTimeout(resolve, 2300));

      const afterWindowRes = await request(testApp)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ipA)
        .send({
          email: 'resp-throttle@example.edu',
          password: 'ValidPassword123!',
        });

      expect(afterWindowRes.status).toBe(200);
      expect(typeof afterWindowRes.body.data.token).toBe('string');
    },
    15000
  );

  it('returns identical generic 429 RATE_LIMITED for existing and unknown emails (zero email enumeration)', async () => {
    await createUser({
      email: 'enum-target@example.edu',
      password: 'ValidPassword123!',
      role: 'RESPONDENT',
    });

    const ip = '203.0.113.11';

    for (let i = 0; i < 10; i++) {
      const failRes = await request(testApp)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({
          email: 'enum-target@example.edu',
          password: `WrongPassword${i}!`,
        });

      expect(failRes.status).toBe(401);
      expect(failRes.body.error.code).toBe('INVALID_CREDENTIALS');
    }

    const existingEmailRes = await request(testApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({
        email: 'enum-target@example.edu',
        password: 'WrongPasswordFinal!',
      });

    expect(existingEmailRes.status).toBe(429);
    expect(existingEmailRes.body.error).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many failed login attempts. Please try again later.',
      requestId: expect.any(String),
    });
    expect(existingEmailRes.headers['x-request-id']).toBe(existingEmailRes.body.error.requestId);

    const unknownEmailRes = await request(testApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({
        email: 'ghost@example.edu',
        password: 'WrongPasswordFinal!',
      });

    expect(unknownEmailRes.status).toBe(429);
    expect(unknownEmailRes.body.error).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many failed login attempts. Please try again later.',
      requestId: expect.any(String),
    });
    expect(unknownEmailRes.headers['x-request-id']).toBe(unknownEmailRes.body.error.requestId);

    expect(unknownEmailRes.body.error.code).toBe(existingEmailRes.body.error.code);
    expect(unknownEmailRes.body.error.message).toBe(existingEmailRes.body.error.message);
    expect(JSON.stringify(existingEmailRes.body)).not.toContain('enum-target@example.edu');
    expect(JSON.stringify(unknownEmailRes.body)).not.toContain('ghost@example.edu');
  });

  it('does not count successful logins against the failed-attempt quota (skipSuccessfulRequests)', async () => {
    await createUser({
      email: 'good-login@example.edu',
      password: 'ValidPassword123!',
      role: 'RESPONDENT',
    });

    const ip = '203.0.113.30';

    for (let i = 0; i < 11; i++) {
      const okRes = await request(testApp)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({
          email: 'good-login@example.edu',
          password: 'ValidPassword123!',
        });

      expect(okRes.status).toBe(200);
      expect(typeof okRes.body.data.token).toBe('string');
    }
  });

  it(
    'allows 15 concurrent valid logins from one IP while still throttling 10 failed + 11th from another IP',
    async () => {
      await createUser({
        email: 'concurrent-valid@example.edu',
        password: 'ValidPassword123!',
        role: 'RESPONDENT',
      });

      const ipConcurrent = '203.0.113.40';
      const ipAbuser = '203.0.113.41';

      const server = await new Promise<Server>((resolve) => {
        const s = testApp.listen(0, '127.0.0.1', () => resolve(s));
      });

      try {
        const concurrentResponses = await Promise.all(
          Array.from({ length: 15 }, () =>
            request(server)
              .post('/api/v1/auth/login')
              .set('X-Forwarded-For', ipConcurrent)
              .send({
                email: 'concurrent-valid@example.edu',
                password: 'ValidPassword123!',
              })
          )
        );

        expect(concurrentResponses.map((r) => r.status)).toEqual(Array(15).fill(200));
        for (const res of concurrentResponses) {
          expect(typeof res.body.data?.token).toBe('string');
        }

        for (let i = 0; i < 10; i++) {
          const payload =
            i < 8
              ? { email: 'concurrent-valid@example.edu', password: `WrongPassword${i}!` }
              : { email: 'not-an-email', password: '' };

          const failRes = await request(server)
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', ipAbuser)
            .send(payload);

          if (i < 8) {
            expect(failRes.status).toBe(401);
            expect(failRes.body.error.code).toBe('INVALID_CREDENTIALS');
          } else {
            expect(failRes.status).toBe(400);
            expect(failRes.body.error.code).toBe('VALIDATION_ERROR');
          }
        }

        const throttledRes = await request(server)
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', ipAbuser)
          .send({
            email: 'concurrent-valid@example.edu',
            password: 'ValidPassword123!',
          });

        expect(throttledRes.status).toBe(429);
        expect(throttledRes.body.error).toEqual({
          code: 'RATE_LIMITED',
          message: 'Too many failed login attempts. Please try again later.',
          requestId: expect.any(String),
        });
        expect(throttledRes.body.data).toBeUndefined();
        expect(throttledRes.headers['x-request-id']).toBe(throttledRes.body.error.requestId);
        expect(throttledRes.headers['retry-after']).toBeDefined();
        expect(
          throttledRes.headers['ratelimit-limit'] ?? throttledRes.headers['ratelimit']
        ).toBeDefined();
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve()))
        );
      }
    },
    15000
  );

  it('preserves default production throttling config values (10 attempts per 60 seconds)', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      DATABASE_URL: 'postgresql://survey:change-me-db-password@localhost:5432/survey',
      JWT_SECRET: 'x'.repeat(32),
      JWT_EXPIRES_MINUTES: '60',
      BCRYPT_COST: '12',
    });

    expect(config.LOGIN_RATE_MAX_FAILED).toBe(10);
    expect(config.LOGIN_RATE_WINDOW_SECONDS).toBe(60);
  });
});
