import { describe, it, expect } from 'vitest';
import {
  validateAnswers,
  SurveyForValidation,
  AnswerItemInput,
} from '../../src/domain/validateAnswers';

describe('TEST-F03-07 (Unit): validateAnswers Pure Domain Rules (BR-06, AC-F03-07)', () => {
  // Fixture: S-PUB structure with Q1 single-choice (required), Q2 rating (required), Q3 single-choice (optional)
  const fixtureSurvey: SurveyForValidation = {
    id: 's-pub-uuid',
    questions: [
      {
        id: 'q1-sc-req',
        position: 1,
        type: 'SINGLE_CHOICE',
        required: true,
        options: [
          { id: 'o1-q1', position: 1 },
          { id: 'o2-q1', position: 2 },
          { id: 'o3-q1', position: 3 },
        ],
      },
      {
        id: 'q2-rat-req',
        position: 2,
        type: 'RATING',
        required: true,
        options: [],
      },
      {
        id: 'q3-sc-opt',
        position: 3,
        type: 'SINGLE_CHOICE',
        required: false,
        options: [
          { id: 'o1-q3', position: 1 },
          { id: 'o2-q3', position: 2 },
        ],
      },
    ],
  };

  describe('Invalid Answer Problem Rows (each reported on specific field)', () => {
    it('reports field "answers" when a required question (Q2) is missing', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o2-q1'] },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'answers',
          issue: expect.stringMatching(/question 2 is required/i),
        })
      );
    });

    it('reports field "answers" when answers array is empty and required questions exist', () => {
      const answers: AnswerItemInput[] = [];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'answers',
          issue: expect.stringMatching(/required/i),
        })
      );
    });

    it('reports field "answers[i].questionId" when a questionId belongs to another survey', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o2-q1'] },
        { questionId: 'q2-rat-req', rating: 4 },
        { questionId: 'unknown-question-id', optionIds: ['o1-q1'] },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'answers[2].questionId',
        })
      );
    });

    it('reports field "answers[i].questionId" when a question is answered twice', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o1-q1'] },
        { questionId: 'q1-sc-req', optionIds: ['o2-q1'] },
        { questionId: 'q2-rat-req', rating: 4 },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'answers[1].questionId',
          issue: expect.stringMatching(/twice|duplicate|already/i),
        })
      );
    });

    it('reports field "answers[i].optionIds" when single-choice has more than one optionId', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o1-q1', 'o2-q1'] },
        { questionId: 'q2-rat-req', rating: 4 },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'answers[0].optionIds',
          issue: expect.stringMatching(/exactly 1|single/i),
        })
      );
    });

    it('reports field "answers[i].optionIds" when optionId belongs to another question or is unknown', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o1-q3'] }, // o1-q3 is from Q3, not Q1!
        { questionId: 'q2-rat-req', rating: 4 },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'answers[0].optionIds',
          issue: expect.stringMatching(/not one of that question's options|invalid option/i),
        })
      );
    });

    it('reports field "answers[i].optionIds" when single-choice question is answered with rating instead of optionIds', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', rating: 3 },
        { questionId: 'q2-rat-req', rating: 4 },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'answers[0].optionIds',
        })
      );
    });

    it.each([0, 6, 3.5])(
      'reports field "answers[i].rating" when rating is %s (outside integer 1-5)',
      (invalidRating) => {
        const answers: AnswerItemInput[] = [
          { questionId: 'q1-sc-req', optionIds: ['o1-q1'] },
          { questionId: 'q2-rat-req', rating: invalidRating },
        ];
        const result = validateAnswers(fixtureSurvey, answers);

        expect(result.isValid).toBe(false);
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            field: 'answers[1].rating',
            issue: expect.stringMatching(/integer from 1 to 5|1-5/i),
          })
        );
      }
    );

    it('reports field "answers[i].rating" when rating question is answered with optionIds instead of rating', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o1-q1'] },
        { questionId: 'q2-rat-req', optionIds: ['o1-q1'] },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          field: 'answers[1].rating',
        })
      );
    });

    it('reports ALL validation problems together in details (never stops on first error)', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o1-q1', 'o2-q1'] }, // 2 options
        { questionId: 'q2-rat-req', rating: 7 }, // rating 7
        { questionId: 'unknown-id', optionIds: ['o1-q1'] }, // unknown question
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(false);
      expect(result.errors.length).toBeGreaterThanOrEqual(3);
      expect(result.errors.some((e) => e.field === 'answers[0].optionIds')).toBe(true);
      expect(result.errors.some((e) => e.field === 'answers[1].rating')).toBe(true);
      expect(result.errors.some((e) => e.field === 'answers[2].questionId')).toBe(true);
    });
  });

  describe('Accepted Boundary Rows', () => {
    it('accepts rating 1 and optional question omitted', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o1-q1'] },
        { questionId: 'q2-rat-req', rating: 1 },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(true);
      expect(result.errors).toEqual([]);
    });

    it('accepts rating 5 and optional question answered', () => {
      const answers: AnswerItemInput[] = [
        { questionId: 'q1-sc-req', optionIds: ['o2-q1'] },
        { questionId: 'q2-rat-req', rating: 5 },
        { questionId: 'q3-sc-opt', optionIds: ['o1-q3'] },
      ];
      const result = validateAnswers(fixtureSurvey, answers);

      expect(result.isValid).toBe(true);
      expect(result.errors).toEqual([]);
    });

    it('accepts empty answers array when survey has zero required questions', () => {
      const optionalOnlySurvey: SurveyForValidation = {
        id: 'opt-survey-uuid',
        questions: [
          {
            id: 'q-opt',
            position: 1,
            type: 'SINGLE_CHOICE',
            required: false,
            options: [{ id: 'opt-1', position: 1 }],
          },
        ],
      };
      const result = validateAnswers(optionalOnlySurvey, []);

      expect(result.isValid).toBe(true);
      expect(result.errors).toEqual([]);
    });
  });
});

type ExtendedAnswerItemInput = AnswerItemInput & { text?: string };
const validateExtendedAnswers = (
  survey: SurveyForValidation,
  answers: ExtendedAnswerItemInput[]
) => validateAnswers(survey, answers as unknown as AnswerItemInput[]);

describe('TEST-F06-02 (Unit TDD): validateAnswers MULTIPLE_CHOICE Rules (AC-F06-02, FR-16, BR-06)', () => {
  const mcSurvey: SurveyForValidation = {
    id: 's-mc-uuid',
    questions: [
      {
        id: 'q1-mc-req',
        position: 1,
        type: 'MULTIPLE_CHOICE',
        required: true,
        options: [
          { id: 'o1-q1', position: 1 },
          { id: 'o2-q1', position: 2 },
          { id: 'o3-q1', position: 3 },
        ],
      },
      {
        id: 'q2-other',
        position: 2,
        type: 'SINGLE_CHOICE',
        required: false,
        options: [
          { id: 'o-other-1', position: 1 },
          { id: 'o-other-2', position: 2 },
        ],
      },
      {
        id: 'q3-mc-opt',
        position: 3,
        type: 'MULTIPLE_CHOICE',
        required: false,
        options: [
          { id: 'o1-q3', position: 1 },
          { id: 'o2-q3', position: 2 },
        ],
      },
      {
        id: 'q4-rat-opt',
        position: 4,
        type: 'RATING',
        required: false,
        options: [],
      },
    ],
  };

  it('accepts 1 selected option, multiple distinct options, and omitting optional MULTIPLE_CHOICE', () => {
    expect(
      validateExtendedAnswers(mcSurvey, [{ questionId: 'q1-mc-req', optionIds: ['o1-q1'] }])
    ).toEqual({ isValid: true, errors: [] });

    expect(
      validateExtendedAnswers(mcSurvey, [
        { questionId: 'q1-mc-req', optionIds: ['o1-q1', 'o3-q1'] },
        { questionId: 'q3-mc-opt', optionIds: ['o1-q3', 'o2-q3'] },
      ])
    ).toEqual({ isValid: true, errors: [] });
  });

  it('rejects empty optionIds [] on field answers[0].optionIds', () => {
    const res = validateExtendedAnswers(mcSurvey, [{ questionId: 'q1-mc-req', optionIds: [] }]);
    expect(res.isValid).toBe(false);
    expect(res.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].optionIds' })
    );
  });

  it('rejects duplicate option IDs in the same MULTIPLE_CHOICE answer on field answers[0].optionIds', () => {
    const res = validateExtendedAnswers(mcSurvey, [
      { questionId: 'q1-mc-req', optionIds: ['o1-q1', 'o1-q1'] },
    ]);
    expect(res.isValid).toBe(false);
    expect(res.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].optionIds' })
    );
  });

  it('rejects foreign or mixed foreign option IDs on field answers[0].optionIds', () => {
    const foreignOnly = validateExtendedAnswers(mcSurvey, [
      { questionId: 'q1-mc-req', optionIds: ['o-other-1'] },
    ]);
    expect(foreignOnly.isValid).toBe(false);
    expect(foreignOnly.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].optionIds' })
    );

    const mixedForeign = validateExtendedAnswers(mcSurvey, [
      { questionId: 'q1-mc-req', optionIds: ['o1-q1', 'o-other-1'] },
    ]);
    expect(mixedForeign.isValid).toBe(false);
    expect(mixedForeign.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].optionIds' })
    );
  });

  it('rejects MULTIPLE_CHOICE answer when rating or text is present on field answers[0].optionIds', () => {
    const withRating = validateExtendedAnswers(mcSurvey, [
      { questionId: 'q1-mc-req', optionIds: ['o1-q1'], rating: 4 },
    ]);
    expect(withRating.isValid).toBe(false);
    expect(withRating.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].optionIds' })
    );

    const withText = validateExtendedAnswers(mcSurvey, [
      { questionId: 'q1-mc-req', optionIds: ['o1-q1'], text: 'hi' },
    ]);
    expect(withText.isValid).toBe(false);
    expect(withText.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].optionIds' })
    );
  });

  it('rejects omitted required MULTIPLE_CHOICE question on field answers', () => {
    const res = validateExtendedAnswers(mcSurvey, []);
    expect(res.isValid).toBe(false);
    expect(res.errors).toContainEqual(
      expect.objectContaining({
        field: 'answers',
        issue: expect.stringMatching(/question 1 is required/i),
      })
    );
  });

  it('rejects extra text field on SINGLE_CHOICE and RATING questions', () => {
    const scWithText = validateExtendedAnswers(mcSurvey, [
      { questionId: 'q1-mc-req', optionIds: ['o1-q1'] },
      { questionId: 'q2-other', optionIds: ['o-other-1'], text: 'extra' },
    ]);
    expect(scWithText.isValid).toBe(false);
    expect(scWithText.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[1].optionIds' })
    );

    const ratWithText = validateExtendedAnswers(mcSurvey, [
      { questionId: 'q1-mc-req', optionIds: ['o1-q1'] },
      { questionId: 'q4-rat-opt', rating: 4, text: 'extra' },
    ]);
    expect(ratWithText.isValid).toBe(false);
    expect(ratWithText.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[1].rating' })
    );
  });
});

describe('TEST-F06-03 (Unit TDD): validateAnswers FREE_TEXT Rules (AC-F06-03, FR-16, BR-06)', () => {
  const ftSurvey: SurveyForValidation = {
    id: 's-ft-uuid',
    questions: [
      {
        id: 'q1-ft-req',
        position: 1,
        type: 'FREE_TEXT',
        required: true,
        options: [],
      },
      {
        id: 'q2-ft-opt',
        position: 2,
        type: 'FREE_TEXT',
        required: false,
        options: [],
      },
    ],
  };

  it('accepts 1-char text and 1,000-char UTF-8 (Thai + English) text on required FREE_TEXT', () => {
    expect(
      validateExtendedAnswers(ftSurvey, [{ questionId: 'q1-ft-req', text: 'A' }])
    ).toEqual({ isValid: true, errors: [] });

    const utf8Text1000 = 'ก'.repeat(500) + 'a'.repeat(500);
    expect(utf8Text1000).toHaveLength(1000);
    expect(
      validateExtendedAnswers(ftSurvey, [{ questionId: 'q1-ft-req', text: utf8Text1000 }])
    ).toEqual({ isValid: true, errors: [] });
  });

  it('rejects empty string, whitespace-only text, and missing text on required FREE_TEXT on field answers[0].text', () => {
    for (const badPayload of [
      { questionId: 'q1-ft-req', text: '' },
      { questionId: 'q1-ft-req', text: '   \n\t ' },
      { questionId: 'q1-ft-req' },
    ]) {
      const res = validateExtendedAnswers(ftSurvey, [badPayload]);
      expect(res.isValid).toBe(false);
      expect(res.errors).toContainEqual(
        expect.objectContaining({ field: 'answers[0].text' })
      );
    }
  });

  it('rejects omitted required FREE_TEXT on field answers', () => {
    const res = validateExtendedAnswers(ftSurvey, []);
    expect(res.isValid).toBe(false);
    expect(res.errors).toContainEqual(
      expect.objectContaining({
        field: 'answers',
        issue: expect.stringMatching(/question 1 is required/i),
      })
    );
  });

  it('rejects 1,001-char text on both required and optional FREE_TEXT on field answers[i].text', () => {
    const tooLong = 'x'.repeat(1001);

    const reqTooLong = validateExtendedAnswers(ftSurvey, [
      { questionId: 'q1-ft-req', text: tooLong },
    ]);
    expect(reqTooLong.isValid).toBe(false);
    expect(reqTooLong.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].text' })
    );

    const optTooLong = validateExtendedAnswers(ftSurvey, [
      { questionId: 'q1-ft-req', text: 'Valid' },
      { questionId: 'q2-ft-opt', text: tooLong },
    ]);
    expect(optTooLong.isValid).toBe(false);
    expect(optTooLong.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[1].text' })
    );
  });

  it('accepts omitted, empty, or whitespace-only text (<= 1000 chars) on optional FREE_TEXT', () => {
    expect(
      validateExtendedAnswers(ftSurvey, [{ questionId: 'q1-ft-req', text: 'Valid' }])
    ).toEqual({ isValid: true, errors: [] });

    expect(
      validateExtendedAnswers(ftSurvey, [
        { questionId: 'q1-ft-req', text: 'Valid' },
        { questionId: 'q2-ft-opt', text: '' },
      ])
    ).toEqual({ isValid: true, errors: [] });

    expect(
      validateExtendedAnswers(ftSurvey, [
        { questionId: 'q1-ft-req', text: 'Valid' },
        { questionId: 'q2-ft-opt', text: '   \n\t ' },
      ])
    ).toEqual({ isValid: true, errors: [] });
  });

  it('rejects FREE_TEXT answer with optionIds or rating on field answers[0].text', () => {
    const withOpts = validateExtendedAnswers(ftSurvey, [
      { questionId: 'q1-ft-req', text: 'ok', optionIds: ['o1'] },
    ]);
    expect(withOpts.isValid).toBe(false);
    expect(withOpts.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].text' })
    );

    const withRating = validateExtendedAnswers(ftSurvey, [
      { questionId: 'q1-ft-req', text: 'ok', rating: 3 },
    ]);
    expect(withRating.isValid).toBe(false);
    expect(withRating.errors).toContainEqual(
      expect.objectContaining({ field: 'answers[0].text' })
    );
  });

  it('collects MULTIPLE_CHOICE and FREE_TEXT errors together in one pass', () => {
    const combinedSurvey: SurveyForValidation = {
      id: 's-combined',
      questions: [
        {
          id: 'q1-mc',
          position: 1,
          type: 'MULTIPLE_CHOICE',
          required: true,
          options: [{ id: 'o1', position: 1 }, { id: 'o2', position: 2 }],
        },
        {
          id: 'q2-ft',
          position: 2,
          type: 'FREE_TEXT',
          required: true,
          options: [],
        },
      ],
    };

    const res = validateExtendedAnswers(combinedSurvey, [
      { questionId: 'q1-mc', optionIds: ['o1', 'o1'] },
      { questionId: 'q2-ft', text: '   ' },
    ]);
    expect(res.isValid).toBe(false);
    expect(res.errors).toContainEqual(expect.objectContaining({ field: 'answers[0].optionIds' }));
    expect(res.errors).toContainEqual(expect.objectContaining({ field: 'answers[1].text' }));
  });
});
