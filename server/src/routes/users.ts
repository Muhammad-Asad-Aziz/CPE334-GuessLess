import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import { NotFoundError } from '../errors';
import {
  listUsersQuerySchema,
  updateUserActiveSchema,
  userIdParamSchema,
  type ListUsersQuery,
} from '../schemas/userSchema';
import { UserService } from '../services/UserService';

export const usersRouter = Router();

function validateUserIdParam(req: Request, _res: Response, next: NextFunction) {
  const parsed = userIdParamSchema.safeParse(req.params);
  if (!parsed.success) {
    return next(new NotFoundError('User not found.'));
  }
  next();
}

// GET /api/v1/users
usersRouter.get(
  '/',
  authenticate,
  requireRole('ADMIN'),
  validate(listUsersQuerySchema, 'query'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, pageSize } = req.query as unknown as ListUsersQuery;
      const result = await UserService.listUsers(page, pageSize);
      return res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/v1/users/:userId
usersRouter.patch(
  '/:userId',
  authenticate,
  requireRole('ADMIN'),
  validateUserIdParam,
  validate(updateUserActiveSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await UserService.setUserActive(
        req.user!.id,
        req.params.userId,
        req.body.isActive
      );
      return res.status(200).json({ data: updated });
    } catch (err) {
      next(err);
    }
  }
);
