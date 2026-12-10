import { z } from 'zod';
import { parseBangkokDateRange } from '../domain/calendarDay';

export const optionInputSchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, 'must be between 1 and 100 characters')
      .max(100, 'must be at most 100 characters'),
  })
  .strict();

export const singleChoiceQuestionSchema = z
  .object({
    type: z.literal('SINGLE_CHOICE'),
    text: z
      .string()
      .trim()
      .min(1, 'must be between 1 and 300 characters')
      .max(300, 'must be at most 300 characters'),
    required: z.boolean().default(true),
    options: z.array(optionInputSchema).max(10, 'must have at most 10 options').default([]),
  })
  .strict();

export const multipleChoiceQuestionSchema = z
  .object({
    type: z.literal('MULTIPLE_CHOICE'),
    text: z
      .string()
      .trim()
      .min(1, 'must be between 1 and 300 characters')
      .max(300, 'must be at most 300 characters'),
    required: z.boolean().default(true),
    options: z.array(optionInputSchema).max(10, 'must have at most 10 options').default([]),
  })
  .strict();

export const ratingQuestionSchema = z
  .object({
    type: z.literal('RATING'),
    text: z
      .string()
      .trim()
      .min(1, 'must be between 1 and 300 characters')
      .max(300, 'must be at most 300 characters'),
    required: z.boolean().default(true),
    options: z
      .array(z.unknown())
      .max(0, 'rating questions cannot have options')
      .optional()
      .default([]),
  })
  .strict();

export const freeTextQuestionSchema = z
  .object({
    type: z.literal('FREE_TEXT'),
    text: z
      .string()
      .trim()
      .min(1, 'must be between 1 and 300 characters')
      .max(300, 'must be at most 300 characters'),
    required: z.boolean().default(true),
    options: z
      .array(z.unknown())
      .max(0, 'free-text questions cannot have options')
      .optional()
      .default([]),
  })
  .strict();

export const questionInputSchema = z.discriminatedUnion('type', [
  singleChoiceQuestionSchema,
  multipleChoiceQuestionSchema,
  ratingQuestionSchema,
  freeTextQuestionSchema,
]);

const surveyModeSchema = z
  .enum(['IDENTIFIED', 'ANONYMOUS'], {
    errorMap: () => ({ message: 'must be IDENTIFIED or ANONYMOUS' }),
  })
  .default('IDENTIFIED');

export const createSurveySchema = z
  .object({
    title: z.string().trim().max(120, 'must be at most 120 characters').default(''),
    description: z.string().max(1000, 'must be at most 1000 characters').default(''),
    mode: surveyModeSchema,
    maxResponses: z
      .number({ invalid_type_error: 'must be an integer between 1 and 1000' })
      .int('must be an integer between 1 and 1000')
      .min(1, 'must be between 1 and 1000')
      .max(1000, 'must be between 1 and 1000')
      .nullable()
      .optional(),
    closeAt: z
      .string({ invalid_type_error: 'must be a valid ISO-8601 datetime' })
      .datetime({ offset: true, message: 'must be a valid ISO-8601 datetime' })
      .refine((val) => new Date(val).getTime() > Date.now(), {
        message: 'must be in the future',
      })
      .nullable()
      .optional(),
    questions: z
      .array(questionInputSchema)
      .max(30, 'must have at most 30 questions')
      .default([]),
  })
  .strict();

export type OptionInput = z.infer<typeof optionInputSchema>;
export type QuestionInput = z.infer<typeof questionInputSchema>;
export type CreateSurveyInput = z.infer<typeof createSurveySchema>;

export const updateSurveySchema = z
  .object({
    title: z.string().trim().max(120, 'must be at most 120 characters').optional(),
    description: z.string().max(1000, 'must be at most 1000 characters').optional(),
    mode: z
      .enum(['IDENTIFIED', 'ANONYMOUS'], {
        errorMap: () => ({ message: 'must be IDENTIFIED or ANONYMOUS' }),
      })
      .optional(),
    maxResponses: z
      .number({ invalid_type_error: 'must be an integer between 1 and 1000' })
      .int('must be an integer between 1 and 1000')
      .min(1, 'must be between 1 and 1000')
      .max(1000, 'must be between 1 and 1000')
      .nullable()
      .optional(),
    closeAt: z
      .string({ invalid_type_error: 'must be a valid ISO-8601 datetime' })
      .datetime({ offset: true, message: 'must be a valid ISO-8601 datetime' })
      .nullable()
      .optional(),
    questions: z.array(questionInputSchema).max(30, 'must have at most 30 questions').optional(),
  })
  .strict();

export const eligibilitySchema = z
  .object({
    eligibility: z.enum(['ALL', 'SELECTED'], {
      errorMap: () => ({ message: 'must be ALL or SELECTED' }),
    }),
    respondentIds: z
      .array(z.string(), { invalid_type_error: 'must be an array of respondent UUIDs' })
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.eligibility === 'ALL') {
      if (data.respondentIds && data.respondentIds.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['respondentIds'],
          message: 'must be empty when eligibility is ALL',
        });
      }
      return;
    }

    if (!data.respondentIds || data.respondentIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['respondentIds'],
        message: 'at least 1 respondent is required when eligibility is SELECTED',
      });
      return;
    }

    const uuidCheck = z.string().uuid();
    for (const id of data.respondentIds) {
      if (!uuidCheck.safeParse(id).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['respondentIds'],
          message: 'must contain valid UUIDs',
        });
        return;
      }
    }

    if (new Set(data.respondentIds).size !== data.respondentIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['respondentIds'],
        message: 'must contain unique respondent IDs',
      });
    }
  });

export type UpdateSurveyInput = z.infer<typeof updateSurveySchema>;
export type EligibilityInput = z.infer<typeof eligibilitySchema>;

export const uuidParamSchema = z.object({
  id: z.string().uuid('must be a valid UUID'),
});

const coercePositiveInt = (defaultValue: number, fieldLabel: string) =>
  z.preprocess((val) => {
    if (val === undefined) return defaultValue;
    if (typeof val !== 'string' || val.trim() === '') return NaN;
    return Number(val);
  }, z.number({ invalid_type_error: `${fieldLabel} must be an integer` }).int(`${fieldLabel} must be an integer`).min(1, `${fieldLabel} must be at least 1`));

export const listSurveysQuerySchema = z.object({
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

export const emptyBodySchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z.object({}).strict()
);

export type ListSurveysQuery = z.infer<typeof listSurveysQuerySchema>;

export const surveyResponseIdParamsSchema = z.object({
  id: z.string().uuid('must be a valid UUID'),
  responseId: z.string().uuid('must be a valid UUID'),
});

export const listSurveyResponsesQuerySchema = z
  .object({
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
  })
  .strict();

export const summaryQuerySchema = z
  .object({
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const parsed = parseBangkokDateRange({ from: data.from, to: data.to });
    if (!parsed.ok) {
      for (const err of parsed.errors) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [err.field],
          message: err.issue,
        });
      }
    }
  });

export const exportQuerySchema = z
  .object({
    format: z.literal('csv', {
      errorMap: () => ({ message: 'must be csv' }),
    }),
    scope: z
      .enum(['summary', 'responses'], {
        errorMap: () => ({ message: 'must be summary or responses' }),
      })
      .default('summary'),
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const parsed = parseBangkokDateRange({ from: data.from, to: data.to });
    if (!parsed.ok) {
      for (const err of parsed.errors) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [err.field],
          message: err.issue,
        });
      }
    }
  });

export type ListSurveyResponsesQuery = z.infer<typeof listSurveyResponsesQuerySchema>;
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;
export type ExportQuery = z.infer<typeof exportQuerySchema>;
