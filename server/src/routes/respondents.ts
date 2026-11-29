import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requireRole } from '../middleware/requireRole';
import { SurveyService } from '../services/SurveyService';

export const respondentsRouter = Router();

// GET /api/v1/respondents
respondentsRouter.get(
  '/',
  authenticate,
  requireRole('SURVEY_OWNER'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const respondents = await SurveyService.listActiveRespondents();
      return res.status(200).json({ data: respondents });
    } catch (err) {
      next(err);
    }
  }
);
