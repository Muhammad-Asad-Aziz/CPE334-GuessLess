import { describe, it, expect } from 'vitest';
import {
  createSurveySchema,
  eligibilitySchema,
  updateSurveySchema,
} from '../../src/schemas/surveySchema';

describe('Survey Create / Save-Draft Schema (TEST-F02-01, AC-F02-01)', () => {
  const validBaseRequest = {
    title: 'Lab feedback',
    description: 'Week 10 lab evaluation',
    mode: 'IDENTIFIED' as const,
    questions: [
      {
        type: 'SINGLE_CHOICE' as const,
        text: 'Was the lab clear?',
        required: true,
        options: [{ text: 'Yes' }, { text: 'No' }],
      },
      {
        type: 'RATING' as const,
        text: 'Rate the lab overall',
        required: true,
      },
    ],
  };

  it('accepts a valid complete draft and applies defaults', () => {
    const res = createSurveySchema.safeParse(validBaseRequest);
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.title).toBe('Lab feedback');
      expect(res.data.mode).toBe('IDENTIFIED');
      expect(res.data.questions).toHaveLength(2);
    }
  });

  it('accepts an empty object using draft defaults (incomplete draft)', () => {
    const res = createSurveySchema.safeParse({});
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data).toEqual({
        title: '',
        description: '',
        mode: 'IDENTIFIED',
        questions: [],
      });
    }
  });

  // Row 1: title of 0 characters, no questions -> accepted
  it('accepts title of 0 characters with no questions (row 1)', () => {
    const res = createSurveySchema.safeParse({
      ...validBaseRequest,
      title: '',
      questions: [],
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.title).toBe('');
      expect(res.data.questions).toEqual([]);
    }
  });

  it('trims title and treats spaces-only title as empty draft title', () => {
    const res = createSurveySchema.safeParse({
      title: '   ',
      questions: [],
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.title).toBe('');
    }
  });

  // Row 2: title of 120 characters -> accepted
  it('accepts title of 120 characters (row 2)', () => {
    const title120 = 'a'.repeat(120);
    const res = createSurveySchema.safeParse({
      ...validBaseRequest,
      title: `  ${title120}  `,
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.title).toBe(title120);
      expect(res.data.title).toHaveLength(120);
    }
  });

  // Row 3: title of 121 characters -> rejected, field title
  it('rejects title of 121 characters on field title (row 3)', () => {
    const res = createSurveySchema.safeParse({
      ...validBaseRequest,
      title: 'a'.repeat(121),
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((i) => i.path.join('.') === 'title')).toBe(true);
    }
  });

  // Row 4: description of 1,001 characters -> rejected, field description
  it('accepts description of 1,000 characters and rejects 1,001 on field description (row 4)', () => {
    const ok = createSurveySchema.safeParse({
      ...validBaseRequest,
      description: 'd'.repeat(1000),
    });
    expect(ok.success).toBe(true);

    const tooLong = createSurveySchema.safeParse({
      ...validBaseRequest,
      description: 'd'.repeat(1001),
    });
    expect(tooLong.success).toBe(false);
    if (!tooLong.success) {
      expect(tooLong.error.issues.some((i) => i.path.join('.') === 'description')).toBe(true);
    }
  });

  // Row 5: 30 questions -> accepted
  it('accepts 30 questions (row 5)', () => {
    const questions = Array.from({ length: 30 }, (_, idx) => ({
      type: 'RATING' as const,
      text: `Question ${idx + 1}`,
    }));
    const res = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions,
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.questions).toHaveLength(30);
    }
  });

  // Row 6: 31 questions -> rejected, field questions
  it('rejects 31 questions on field questions (row 6)', () => {
    const questions = Array.from({ length: 31 }, (_, idx) => ({
      type: 'RATING' as const,
      text: `Question ${idx + 1}`,
    }));
    const res = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions,
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((i) => i.path.join('.') === 'questions')).toBe(true);
    }
  });

  // Row 7: question text of 0 or 301 characters -> rejected, field questions[i].text
  it('rejects question text of 0, whitespace-only, or 301 characters and accepts 1 and 300 (row 7)', () => {
    const minOk = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'RATING', text: 'x' }],
    });
    expect(minOk.success).toBe(true);

    const maxOk = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'RATING', text: ` ${'q'.repeat(300)} ` }],
    });
    expect(maxOk.success).toBe(true);

    for (const badText of ['', '   ', 'q'.repeat(301)]) {
      const bad = createSurveySchema.safeParse({
        ...validBaseRequest,
        questions: [{ type: 'RATING', text: badText }],
      });
      expect(bad.success).toBe(false);
      if (!bad.success) {
        expect(bad.error.issues.some((i) => i.path.join('.') === 'questions.0.text')).toBe(true);
      }
    }
  });

  // Row 8: single-choice question with 0 options -> accepted (and 1 option accepted in draft)
  it('accepts single-choice question with 0, 1, or 10 options in a draft (row 8)', () => {
    const omittedOptions = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'SINGLE_CHOICE', text: 'Incomplete choice' }],
    });
    expect(omittedOptions.success).toBe(true);

    const zeroOptions = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'SINGLE_CHOICE', text: 'Incomplete choice', options: [] }],
    });
    expect(zeroOptions.success).toBe(true);

    const oneOption = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'SINGLE_CHOICE', text: 'One option draft', options: [{ text: 'Only' }] }],
    });
    expect(oneOption.success).toBe(true);

    const tenOptions = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [
        {
          type: 'SINGLE_CHOICE',
          text: 'Max options',
          options: Array.from({ length: 10 }, (_, idx) => ({ text: `Opt ${idx + 1}` })),
        },
      ],
    });
    expect(tenOptions.success).toBe(true);
  });

  // Row 9: single-choice question with 11 options -> rejected, field questions[i].options
  it('rejects single-choice question with 11 options on field questions[i].options (row 9)', () => {
    const res = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [
        {
          type: 'SINGLE_CHOICE',
          text: 'Too many options',
          options: Array.from({ length: 11 }, (_, idx) => ({ text: `Opt ${idx + 1}` })),
        },
      ],
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((i) => i.path.join('.') === 'questions.0.options')).toBe(true);
    }
  });

  // Row 10: option text of 0 or 101 characters -> rejected, field questions[i].options[j].text
  it('rejects option text of 0, whitespace-only, or 101 characters and accepts 1 and 100 (row 10)', () => {
    const ok = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [
        {
          type: 'SINGLE_CHOICE',
          text: 'Choice',
          options: [{ text: 'a' }, { text: ` ${'o'.repeat(100)} ` }],
        },
      ],
    });
    expect(ok.success).toBe(true);

    for (const badText of ['', '   ', 'o'.repeat(101)]) {
      const bad = createSurveySchema.safeParse({
        ...validBaseRequest,
        questions: [
          {
            type: 'SINGLE_CHOICE',
            text: 'Choice',
            options: [{ text: 'Valid' }, { text: badText }],
          },
        ],
      });
      expect(bad.success).toBe(false);
      if (!bad.success) {
        expect(bad.error.issues.some((i) => i.path.join('.') === 'questions.0.options.1.text')).toBe(
          true
        );
      }
    }
  });

  // Row 11: rating question with options -> rejected, field questions[i].options
  it('accepts rating question with absent or empty options and rejects non-empty options (row 11)', () => {
    const emptyArrOk = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'RATING', text: 'Rate', options: [] }],
    });
    expect(emptyArrOk.success).toBe(true);

    const withOptions = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'RATING', text: 'Rate', options: [{ text: 'Bad' }] }],
    });
    expect(withOptions.success).toBe(false);
    if (!withOptions.success) {
      expect(withOptions.error.issues.some((i) => i.path.join('.') === 'questions.0.options')).toBe(
        true
      );
    }
  });

  // Row 12: mode ANONYMOUS -> accepted (F-07), invalid mode -> rejected, field mode
  it('accepts ANONYMOUS mode (with or without maxResponses) and rejects invalid mode values on field mode (TEST-F07-01, row 12)', () => {
    const anonRes = createSurveySchema.safeParse({
      ...validBaseRequest,
      mode: 'ANONYMOUS',
    });
    expect(anonRes.success).toBe(true);
    if (anonRes.success) {
      expect(anonRes.data.mode).toBe('ANONYMOUS');
    }

    const anonQuotaRes = createSurveySchema.safeParse({
      ...validBaseRequest,
      mode: 'ANONYMOUS',
      maxResponses: 10,
    });
    expect(anonQuotaRes.success).toBe(true);
    if (anonQuotaRes.success) {
      expect(anonQuotaRes.data.mode).toBe('ANONYMOUS');
      expect(anonQuotaRes.data.maxResponses).toBe(10);
    }

    const invalidRes = createSurveySchema.safeParse({
      ...validBaseRequest,
      mode: 'INVALID_MODE',
    });
    expect(invalidRes.success).toBe(false);
    if (!invalidRes.success) {
      const modeIssue = invalidRes.error.issues.find((i) => i.path.join('.') === 'mode');
      expect(modeIssue).toBeDefined();
      expect(modeIssue?.message).toBe('must be IDENTIFIED or ANONYMOUS');
    }
  });

  // Row 13: extended types MULTIPLE_CHOICE & FREE_TEXT accepted in Sprint 2 (F-06); unknown type rejected on questions[i].type
  it('accepts MULTIPLE_CHOICE and FREE_TEXT and rejects unknown question type on field questions[i].type (row 13)', () => {
    for (const supportedType of ['MULTIPLE_CHOICE', 'FREE_TEXT'] as const) {
      const ok = createSurveySchema.safeParse({
        ...validBaseRequest,
        questions: [{ type: supportedType, text: 'Supported in F-06' }],
      });
      expect(ok.success).toBe(true);
    }

    const res = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'INVALID_TYPE', text: 'Unsupported' }],
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((i) => i.path.join('.') === 'questions.0.type')).toBe(true);
    }
  });

  // Row 14: extra server-owned fields -> rejected (BR-08)
  it('rejects extra server-owned fields at top level and nested levels (row 14)', () => {
    for (const extraField of ['ownerId', 'status', 'publishedAt', 'id'] as const) {
      const res = createSurveySchema.safeParse({
        ...validBaseRequest,
        [extraField]: 'spoofed-value',
      });
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(
          res.error.issues.some(
            (i) => i.code === 'unrecognized_keys' && i.keys.includes(extraField)
          )
        ).toBe(true);
      }
    }

    const extraOnQuestion = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [{ type: 'RATING', text: 'Rate', position: 1 }],
    });
    expect(extraOnQuestion.success).toBe(false);
    if (!extraOnQuestion.success) {
      expect(
        extraOnQuestion.error.issues.some(
          (i) =>
            i.path.join('.') === 'questions.0' &&
            i.code === 'unrecognized_keys' &&
            i.keys.includes('position')
        )
      ).toBe(true);
    }

    const extraOnOption = createSurveySchema.safeParse({
      ...validBaseRequest,
      questions: [
        {
          type: 'SINGLE_CHOICE',
          text: 'Choice',
          options: [{ text: 'Yes', id: 'spoof-opt-id' }],
        },
      ],
    });
    expect(extraOnOption.success).toBe(false);
    if (!extraOnOption.success) {
      expect(
        extraOnOption.error.issues.some(
          (i) =>
            i.path.join('.') === 'questions.0.options.0' &&
            i.code === 'unrecognized_keys' &&
            i.keys.includes('id')
        )
      ).toBe(true);
    }
  });

  describe('Survey maxResponses Validation (TEST-F02-10, AC-F02-10, CHG-14)', () => {
    it('accepts omitted maxResponses as unlimited', () => {
      const res = createSurveySchema.safeParse(validBaseRequest);
      expect(res.success).toBe(true);
      if (res.success) {
        const parsed = res.data as Record<string, unknown>;
        expect(parsed.maxResponses ?? null).toBeNull();
      }
    });

    it.each([null, 1, 1000])(
      'accepts valid maxResponses value %s',
      (value) => {
        const res = createSurveySchema.safeParse({
          ...validBaseRequest,
          maxResponses: value,
        });
        expect(res.success).toBe(true);
        if (res.success) {
          const parsed = res.data as Record<string, unknown>;
          expect(parsed.maxResponses).toBe(value);
        }
      }
    );

    it.each([0, -1, 1001, 2.5, 'abc'])(
      'rejects invalid maxResponses value %s on field maxResponses',
      (value) => {
        const res = createSurveySchema.safeParse({
          ...validBaseRequest,
          maxResponses: value,
        });
        expect(res.success).toBe(false);
        if (!res.success) {
          expect(
            res.error.issues.some(
              (i) => i.path.join('.') === 'maxResponses' && i.code !== 'unrecognized_keys'
            )
          ).toBe(true);
        }
      }
    );
  });

  describe('Survey closeAt Validation on createSurveySchema (TEST-F05-01, TEST-F05-04, FR-14)', () => {
    it('accepts omitted closeAt and closeAt: null', () => {
      const omitted = createSurveySchema.safeParse(validBaseRequest);
      expect(omitted.success).toBe(true);

      const nulled = createSurveySchema.safeParse({
        ...validBaseRequest,
        closeAt: null,
      });
      expect(nulled.success).toBe(true);
      if (nulled.success) {
        const parsed = nulled.data as Record<string, unknown>;
        expect(parsed.closeAt).toBeNull();
      }
    });

    it('accepts a strictly future ISO-8601 datetime in UTC or with +07:00 offset', () => {
      const futureUtc = new Date(Date.now() + 3600_000).toISOString();
      const utcRes = createSurveySchema.safeParse({
        ...validBaseRequest,
        closeAt: futureUtc,
      });
      expect(utcRes.success).toBe(true);
      if (utcRes.success) {
        const parsed = utcRes.data as Record<string, unknown>;
        expect(parsed.closeAt).toBe(futureUtc);
      }

      const futureYear = new Date().getUTCFullYear() + 1;
      const futureBangkok = `${futureYear}-12-10T23:59:59+07:00`;
      const bkkRes = createSurveySchema.safeParse({
        ...validBaseRequest,
        closeAt: futureBangkok,
      });
      expect(bkkRes.success).toBe(true);
    });

    it('rejects a past ISO-8601 datetime on field closeAt', () => {
      const pastUtc = new Date(Date.now() - 60_000).toISOString();
      const res = createSurveySchema.safeParse({
        ...validBaseRequest,
        closeAt: pastUtc,
      });
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(
          res.error.issues.some(
            (i) => i.path.join('.') === 'closeAt' && i.code !== 'unrecognized_keys'
          )
        ).toBe(true);
      }
    });

    it.each(['not-a-date', '2026-12-31', 12345])(
      'rejects invalid closeAt format %s on field closeAt',
      (badValue) => {
        const res = createSurveySchema.safeParse({
          ...validBaseRequest,
          closeAt: badValue,
        });
        expect(res.success).toBe(false);
        if (!res.success) {
          expect(
            res.error.issues.some(
              (i) => i.path.join('.') === 'closeAt' && i.code !== 'unrecognized_keys'
            )
          ).toBe(true);
        }
      }
    );
  });

  describe('Survey Update & Eligibility Schemas (TEST-F05-01, TEST-F05-05)', () => {
    it('accepts partial and full updateSurveySchema payloads and empty object', () => {
      expect(updateSurveySchema.safeParse({}).success).toBe(true);
      expect(
        updateSurveySchema.safeParse({
          title: '  Updated Title  ',
          description: 'Updated',
          closeAt: null,
        }).success
      ).toBe(true);
      expect(
        updateSurveySchema.safeParse({
          mode: 'ANONYMOUS',
          maxResponses: 100,
          closeAt: '2027-01-01T00:00:00.000Z',
          questions: [{ type: 'RATING', text: 'Q1', required: true }],
        }).success
      ).toBe(true);
    });

    it('rejects invalid bounds and strict extra fields on updateSurveySchema', () => {
      expect(updateSurveySchema.safeParse({ title: 'a'.repeat(121) }).success).toBe(false);
      expect(
        updateSurveySchema.safeParse({
          questions: Array.from({ length: 31 }, (_, i) => ({
            type: 'RATING' as const,
            text: `Q${i + 1}`,
          })),
        }).success
      ).toBe(false);
      expect(updateSurveySchema.safeParse({ closeAt: 'not-a-date' }).success).toBe(false);
      expect(updateSurveySchema.safeParse({ ownerId: 'spoof' }).success).toBe(false);
      expect(updateSurveySchema.safeParse({ status: 'PUBLISHED' }).success).toBe(false);
    });

    it('validates eligibilitySchema ALL vs SELECTED and strict fields', () => {
      const u1 = '11111111-1111-4111-8111-111111111111';
      const u2 = '22222222-2222-4222-8222-222222222222';

      expect(eligibilitySchema.safeParse({ eligibility: 'ALL' }).success).toBe(true);
      expect(
        eligibilitySchema.safeParse({ eligibility: 'ALL', respondentIds: [] }).success
      ).toBe(true);
      expect(
        eligibilitySchema.safeParse({ eligibility: 'SELECTED', respondentIds: [u1, u2] }).success
      ).toBe(true);

      const nonEmptyAll = eligibilitySchema.safeParse({
        eligibility: 'ALL',
        respondentIds: [u1],
      });
      expect(nonEmptyAll.success).toBe(false);
      if (!nonEmptyAll.success) {
        expect(nonEmptyAll.error.issues.some((i) => i.path.join('.') === 'respondentIds')).toBe(
          true
        );
      }

      for (const badSelected of [
        { eligibility: 'SELECTED' },
        { eligibility: 'SELECTED', respondentIds: [] },
        { eligibility: 'SELECTED', respondentIds: [u1, u1] },
        { eligibility: 'SELECTED', respondentIds: ['not-a-uuid'] },
      ]) {
        const res = eligibilitySchema.safeParse(badSelected);
        expect(res.success).toBe(false);
        if (!res.success) {
          expect(res.error.issues.some((i) => i.path.join('.') === 'respondentIds')).toBe(true);
        }
      }

      expect(eligibilitySchema.safeParse({ eligibility: 'ALL', extra: true }).success).toBe(false);
    });
  });

  describe('F-06 Extended Question Types Schema (TEST-F06-01, AC-F06-01, FR-16)', () => {
    it('accepts MULTIPLE_CHOICE with 0, 1, 2, or 10 options on createSurveySchema and updateSurveySchema', () => {
      const zeroOmitted = createSurveySchema.safeParse({
        title: 'Multi Draft',
        questions: [{ type: 'MULTIPLE_CHOICE', text: 'Select labs' }],
      });
      expect(zeroOmitted.success).toBe(true);

      const zeroArray = createSurveySchema.safeParse({
        title: 'Multi Draft',
        questions: [{ type: 'MULTIPLE_CHOICE', text: 'Select labs', options: [] }],
      });
      expect(zeroArray.success).toBe(true);

      const oneOption = createSurveySchema.safeParse({
        title: 'Multi Draft',
        questions: [{ type: 'MULTIPLE_CHOICE', text: 'Select labs', options: [{ text: 'Lab 5' }] }],
      });
      expect(oneOption.success).toBe(true);

      const twoOptions = createSurveySchema.safeParse({
        title: 'Multi Draft',
        questions: [
          {
            type: 'MULTIPLE_CHOICE',
            text: 'Select labs',
            options: [{ text: '  Lab 5  ' }, { text: 'Lab 6' }],
          },
        ],
      });
      expect(twoOptions.success).toBe(true);
      if (twoOptions.success) {
        const q = twoOptions.data.questions[0];
        if (q.type === 'MULTIPLE_CHOICE') {
          expect(q.options.map((o) => o.text)).toEqual(['Lab 5', 'Lab 6']);
        }
      }

      const tenOptions = updateSurveySchema.safeParse({
        questions: [
          {
            type: 'MULTIPLE_CHOICE',
            text: 'Select up to 10',
            required: false,
            options: Array.from({ length: 10 }, (_, idx) => ({ text: `Opt ${idx + 1}` })),
          },
        ],
      });
      expect(tenOptions.success).toBe(true);
    });

    it('rejects MULTIPLE_CHOICE with 11 options or invalid option text on questions[0].options', () => {
      const elevenOpts = createSurveySchema.safeParse({
        title: 'Too many multi options',
        questions: [
          {
            type: 'MULTIPLE_CHOICE',
            text: 'Pick many',
            options: Array.from({ length: 11 }, (_, idx) => ({ text: `Opt ${idx + 1}` })),
          },
        ],
      });
      expect(elevenOpts.success).toBe(false);
      if (!elevenOpts.success) {
        expect(elevenOpts.error.issues.some((i) => i.path.join('.') === 'questions.0.options')).toBe(
          true
        );
      }

      for (const badText of ['', '   ', 'o'.repeat(101)]) {
        const badOpt = updateSurveySchema.safeParse({
          questions: [
            {
              type: 'MULTIPLE_CHOICE',
              text: 'Pick many',
              options: [{ text: 'Valid' }, { text: badText }],
            },
          ],
        });
        expect(badOpt.success).toBe(false);
        if (!badOpt.success) {
          expect(
            badOpt.error.issues.some((i) => i.path.join('.') === 'questions.0.options.1.text')
          ).toBe(true);
        }
      }
    });

    it('accepts FREE_TEXT with omitted or empty options and rejects non-empty options on questions[0].options', () => {
      const omitted = createSurveySchema.safeParse({
        title: 'Free Text Draft',
        questions: [{ type: 'FREE_TEXT', text: 'Any comments?', required: false }],
      });
      expect(omitted.success).toBe(true);

      const emptyArr = updateSurveySchema.safeParse({
        questions: [{ type: 'FREE_TEXT', text: 'Any comments?', options: [] }],
      });
      expect(emptyArr.success).toBe(true);

      const withOptsCreate = createSurveySchema.safeParse({
        title: 'Bad Free Text',
        questions: [{ type: 'FREE_TEXT', text: 'Comments?', options: [{ text: 'Bad' }] }],
      });
      expect(withOptsCreate.success).toBe(false);
      if (!withOptsCreate.success) {
        expect(
          withOptsCreate.error.issues.some((i) => i.path.join('.') === 'questions.0.options')
        ).toBe(true);
      }

      const withOptsUpdate = updateSurveySchema.safeParse({
        questions: [{ type: 'FREE_TEXT', text: 'Comments?', options: [{ text: 'Bad' }] }],
      });
      expect(withOptsUpdate.success).toBe(false);
      if (!withOptsUpdate.success) {
        expect(
          withOptsUpdate.error.issues.some((i) => i.path.join('.') === 'questions.0.options')
        ).toBe(true);
      }
    });

    it('rejects unknown question type INVALID_TYPE and extra strict keys on extended question types', () => {
      const invalidType = createSurveySchema.safeParse({
        title: 'Unknown Type',
        questions: [{ type: 'INVALID_TYPE', text: 'Unknown' }],
      });
      expect(invalidType.success).toBe(false);
      if (!invalidType.success) {
        expect(invalidType.error.issues.some((i) => i.path.join('.') === 'questions.0.type')).toBe(
          true
        );
      }

      const extraMc = createSurveySchema.safeParse({
        title: 'Extra key MC',
        questions: [{ type: 'MULTIPLE_CHOICE', text: 'Pick', position: 1, options: [] }],
      });
      expect(extraMc.success).toBe(false);

      const extraFt = createSurveySchema.safeParse({
        title: 'Extra key FT',
        questions: [{ type: 'FREE_TEXT', text: 'Write', id: 'spoof' }],
      });
      expect(extraFt.success).toBe(false);
    });
  });
});
