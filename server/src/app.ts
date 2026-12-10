import fs from 'fs';
import path from 'path';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import pinoHttp from 'pino-http';
import { requestIdMiddleware } from './middleware/requestId';
import { createErrorHandler } from './middleware/errorHandler';
import { createLoginRateLimiter } from './middleware/loginRateLimiter';
import { healthRouter } from './routes/health';
import { createAuthRouter } from './routes/auth';
import { surveysRouter } from './routes/surveys';
import { respondentsRouter } from './routes/respondents';
import { usersRouter } from './routes/users';
import { availableSurveysRouter } from './routes/availableSurveys';
import { responsesRouter } from './routes/responses';
import { myResponsesRouter } from './routes/myResponses';
import { NotFoundError } from './errors';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { getConfig, type Config } from './config/index';

export interface CreateAppOptions {
  config?: Partial<Pick<Config, 'LOGIN_RATE_MAX_FAILED' | 'LOGIN_RATE_WINDOW_SECONDS'>>;
  logger?: Logger;
}

function resolveClientDist(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../client/dist'),
    path.resolve(process.cwd(), '../client/dist'),
    path.resolve(process.cwd(), 'client/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

/**
 * Builds an isolated Express application instance with configurable throttling and logger.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const appInstance = express();
  const baseConfig = getConfig();
  const loginRateMaxFailed =
    options.config?.LOGIN_RATE_MAX_FAILED ?? baseConfig.LOGIN_RATE_MAX_FAILED;
  const loginRateWindowSeconds =
    options.config?.LOGIN_RATE_WINDOW_SECONDS ?? baseConfig.LOGIN_RATE_WINDOW_SECONDS;
  const appLogger = options.logger ?? logger;

  // Trust one proxy hop (Cloud Run HTTPS load balancer)
  appInstance.set('trust proxy', 1);

  // Security headers
  appInstance.use(helmet());

  // Request correlation ID
  appInstance.use(requestIdMiddleware);

  // Pino HTTP logger
  appInstance.use(
    pinoHttp({
      logger: appLogger,
      serializers: {
        req: (req) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res) => ({
          statusCode: res.statusCode,
        }),
      },
      customProps: (req) => ({
        requestId: req.id,
      }),
    })
  );

  // Body parser with 100 kB limit
  appInstance.use(express.json({ limit: '100kb' }));

  // Route registration
  // Canonical SDS path: /api/v1/health
  appInstance.use('/api/v1/health', healthRouter);
  // Root alias path: /api/health
  appInstance.use('/api/health', healthRouter);

  // Cloud readiness check (returns 503 when PostgreSQL is unreachable)
  appInstance.get('/api/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ status: 'ready', db: 'connected' });
    } catch {
      res.status(503).json({ status: 'not_ready', db: 'disconnected' });
    }
  });

  // Auth routes (F-01, SR-06 login throttling shared across canonical and alias mounts)
  const loginRateLimiter = createLoginRateLimiter({
    maxFailed: loginRateMaxFailed,
    windowSeconds: loginRateWindowSeconds,
  });
  const authRouterInstance = createAuthRouter(loginRateLimiter);
  appInstance.use('/api/v1/auth', authRouterInstance);
  appInstance.use('/api/auth', authRouterInstance);

  // Owner survey routes (F-02, F-05)
  appInstance.use('/api/v1/surveys', surveysRouter);
  appInstance.use('/api/v1/respondents', respondentsRouter);

  // System Administrator user governance routes (F-09)
  appInstance.use('/api/v1/users', usersRouter);

  // Respondent Available Surveys routes (F-03, FR-08)
  appInstance.use('/api/v1/available-surveys', availableSurveysRouter);
  appInstance.use('/api/available-surveys', availableSurveysRouter);

  // Respondent Submissions & History routes (F-03, FR-03, FR-09)
  appInstance.use('/api/v1', responsesRouter);
  appInstance.use('/api', responsesRouter);

  appInstance.use('/api/v1', myResponsesRouter);
  appInstance.use('/api', myResponsesRouter);

  // Keep all unknown /api/* routes returning structured JSON 404
  appInstance.use('/api', (req, _res, next) => {
    next(new NotFoundError(`Route ${req.method} ${req.originalUrl} not found.`));
  });

  // Serve built React SPA from client/dist in single-container / production mode
  const clientDistDir = process.env.NODE_ENV !== 'test' ? resolveClientDist() : null;
  if (clientDistDir) {
    appInstance.use(express.static(clientDistDir));
    appInstance.get('*', (_req, res) => {
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  // Catch-all 404 handler (active when SPA static build is absent or in test mode)
  appInstance.use((req, _res, next) => {
    next(new NotFoundError(`Route ${req.method} ${req.path} not found.`));
  });

  // Central error handler
  appInstance.use(createErrorHandler(appLogger));

  return appInstance;
}

export const app = createApp();

export default app;
