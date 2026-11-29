import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import { NotFoundError } from '../errors';
import {
  createSurveySchema,
  eligibilitySchema,
  emptyBodySchema,
  listSurveysQuerySchema,
  updateSurveySchema,
  uuidParamSchema,
  type ListSurveysQuery,
} from '../schemas/surveySchema';
import { SurveyService } from '../services/SurveyService';
import { SummaryService } from '../services/SummaryService';

export const surveysRouter = Router();

function validateSurveyIdParam(req: Request, _res: Response, next: NextFunction) {
  const parsed = uuidParamSchema.safeParse(req.params);
  if (!parsed.success) {
    return next(new NotFoundError('Survey not found.'));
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
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const summary = await SummaryService.getSummary(req.user!.id, req.params.id);
      return res.status(200).json({ data: summary });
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
