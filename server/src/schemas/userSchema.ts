import { z } from 'zod';

const coercePositiveInt = (defaultValue: number, fieldLabel: string) =>
  z.preprocess((val) => {
    if (val === undefined) return defaultValue;
    if (typeof val !== 'string' || val.trim() === '') return NaN;
    return Number(val);
  }, z.number({ invalid_type_error: `${fieldLabel} must be an integer` }).int(`${fieldLabel} must be an integer`).min(1, `${fieldLabel} must be at least 1`));

export const listUsersQuerySchema = z.object({
  page: coercePositiveInt(1, 'page'),
  pageSize: z.preprocess(
    (val) => {
      if (val === undefined) return 20;
      if (typeof val !== 'string' || val.trim() === '') return NaN;
      return Number(val);
    },
    z
      .number({ invalid_type_error: 'pageSize must be an integer' })
      .int('pageSize must be an integer')
      .min(1, 'pageSize must be at least 1')
      .max(100, 'pageSize must be at most 100')
  ),
});

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export const userIdParamSchema = z.object({
  userId: z.string().uuid('must be a valid UUID'),
});

export const updateUserActiveSchema = z
  .object({
    isActive: z.boolean({
      required_error: 'isActive is required',
      invalid_type_error: 'isActive must be a boolean',
    }),
  })
  .strict();

export type UpdateUserActiveInput = z.infer<typeof updateUserActiveSchema>;
