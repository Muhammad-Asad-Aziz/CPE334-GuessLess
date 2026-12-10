import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import { NotFoundError } from '../errors';
import {
  createSurveySchema,
  eligibilitySchema,
  emptyBodySchema,
  exportQuerySchema,
  listSurveyResponsesQuerySchema,
  listSurveysQuerySchema,
  summaryQuerySchema,
  surveyResponseIdParamsSchema,
  updateSurveySchema,
  uuidParamSchema,
  type ExportQuery,
  type ListSurveyResponsesQuery,
  type ListSurveysQuery,
  type SummaryQuery,
} from '../schemas/surveySchema';
import { SurveyService } from '../services/SurveyService';
import { SummaryService } from '../services/SummaryService';
import { AnalyticsService } from '../services/AnalyticsService';
import { ExportService } from '../services/ExportService';

export const surveysRouter = Router();

function validateSurveyIdParam(req: Request, _res: Response, next: NextFunction) {
  const parsed = uuidParamSchema.safeParse(req.params);
  if (!parsed.success) {
    return next(new NotFoundError('Survey not found.'));
  }
  next();
}

function validateSurveyAndResponseIdParams(req: Request, _res: Response, next: NextFunction) {
  if (!uuidParamSchema.safeParse({ id: req.params.id }).success) {
    return next(new NotFoundError('Survey not found.'));
  }
  if (!surveyResponseIdParamsSchema.safeParse(req.params).success) {
    return next(new NotFoundError('Response not found.'));
  }
  next();
}

// POST /api/v1/surveys
surveysRouter.post(
  '/',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validate(createSurveySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const survey = await SurveyService.create(req.user!.id, req.body);
      return res.status(201).json({ data: survey });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/v1/surveys
surveysRouter.get(
  '/',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validate(listSurveysQuerySchema, 'query'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, pageSize } = req.query as unknown as ListSurveysQuery;
      const result = await SurveyService.list(req.user!.id, page, pageSize);
      return res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/v1/surveys/:id
surveysRouter.get(
  '/:id',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const survey = await SurveyService.getById(req.user!.id, req.params.id);
      return res.status(200).json({ data: survey });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/v1/surveys/:id/summary
surveysRouter.get(
  '/:id/summary',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  validate(summaryQuerySchema, 'query'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { from, to } = req.query as unknown as SummaryQuery;
      const summary = await SummaryService.getSummary(req.user!.id, req.params.id, { from, to });
      return res.status(200).json({ data: summary });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/v1/surveys/:id/responses (FR-18)
surveysRouter.get(
  '/:id/responses',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  validate(listSurveyResponsesQuerySchema, 'query'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, pageSize } = req.query as unknown as ListSurveyResponsesQuery;
      const result = await AnalyticsService.listSurveyResponses(
        req.user!.id,
        req.params.id,
        page,
        pageSize
      );
      return res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/v1/surveys/:id/responses/:responseId (FR-18)
surveysRouter.get(
  '/:id/responses/:responseId',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyAndResponseIdParams,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await AnalyticsService.getSurveyResponseDetail(
        req.user!.id,
        req.params.id,
        req.params.responseId
      );
      return res.status(200).json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/v1/surveys/:id/export (FR-20)
surveysRouter.get(
  '/:id/export',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  validate(exportQuerySchema, 'query'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { scope, from, to } = req.query as unknown as ExportQuery;
      const { filename, csv } = await ExportService.exportCsv(req.user!.id, req.params.id, {
        scope,
        from,
        to,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/v1/surveys/:id/publish
surveysRouter.post(
  '/:id/publish',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  validate(emptyBodySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const survey = await SurveyService.publish(req.user!.id, req.params.id);
      return res.status(200).json({ data: survey });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/v1/surveys/:id/close
surveysRouter.post(
  '/:id/close',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  validate(emptyBodySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const survey = await SurveyService.close(req.user!.id, req.params.id);
      return res.status(200).json({ data: survey });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/v1/surveys/:id
surveysRouter.patch(
  '/:id',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  validate(updateSurveySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const survey = await SurveyService.update(req.user!.id, req.params.id, req.body);
      return res.status(200).json({ data: survey });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/v1/surveys/:id
surveysRouter.delete(
  '/:id',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  validate(emptyBodySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await SurveyService.deleteDraft(req.user!.id, req.params.id);
      return res.status(204).send();
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/v1/surveys/:id/eligibility
surveysRouter.put(
  '/:id/eligibility',
  authenticate,
  requireRole('SURVEY_OWNER'),
  validateSurveyIdParam,
  validate(eligibilitySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await SurveyService.updateEligibility(req.user!.id, req.params.id, req.body);
      return res.status(200).json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);
