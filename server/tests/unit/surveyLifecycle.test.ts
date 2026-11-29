import { describe, it, expect } from 'vitest';
import {
  publishChecks,
  canTransition,
  checkSurveyChange,
  type SurveyStatus,
  type SurveyChangeKind,
} from '../../src/domain/surveyLifecycle';

describe('Survey Lifecycle Domain Rules', () => {
  describe('publishChecks (TEST-F02-04 TDD, AC-F02-04, BR-04)', () => {
    it('passes a complete survey with non-blank title, >=1 question, and >=2 options per choice question', () => {
      const failures = publishChecks({
        title: 'Course Evaluation',
        questions: [
          {
            type: 'SINGLE_CHOICE',
            options: [{ text: 'Yes' }, { text: 'No' }],
          },
          {
            type: 'RATING',
            options: [],
          },
        ],
      });
      expect(failures).toEqual([]);
    });

    it('fails when title is empty string', () => {
      const failures = publishChecks({
        title: '',
        questions: [{ type: 'RATING', options: [] }],
      });
      expect(failures).toEqual([
        { field: 'title', issue: 'must not be empty to publish' },
      ]);
    });

    it('fails when title is spaces/whitespace only', () => {
      const failures = publishChecks({
        title: '   \t\n ',
        questions: [{ type: 'RATING', options: [] }],
      });
      expect(failures).toEqual([
        { field: 'title', issue: 'must not be empty to publish' },
      ]);
    });

    it('fails when survey has 0 questions', () => {
      const failures = publishChecks({
        title: 'Valid Title',
        questions: [],
      });
      expect(failures).toEqual([
        { field: 'questions', issue: 'at least 1 question is required to publish' },
      ]);
    });

    it('fails when first single-choice question has 1 option', () => {
      const failures = publishChecks({
        title: 'Valid Title',
        questions: [{ type: 'SINGLE_CHOICE', options: [{ text: 'Only option' }] }],
      });
      expect(failures).toEqual([
        {
          field: 'questions[0].options',
          issue: 'a choice question needs at least 2 options to publish',
        },
      ]);
    });

    it('fails when first single-choice question has 0 options', () => {
      const failures = publishChecks({
        title: 'Valid Title',
        questions: [{ type: 'SINGLE_CHOICE', options: [] }],
      });
      expect(failures).toEqual([
        {
          field: 'questions[0].options',
          issue: 'a choice question needs at least 2 options to publish',
        },
      ]);
    });

    it('reports EVERY failed check together and uses zero-based index in position order', () => {
      const failures = publishChecks({
        title: '   ',
        questions: [
          { position: 2, type: 'SINGLE_CHOICE', options: [{ text: 'Only one' }] },
          { position: 1, type: 'RATING', options: [] },
          { position: 3, type: 'SINGLE_CHOICE', options: [] },
        ],
      });
      expect(failures).toEqual([
        { field: 'title', issue: 'must not be empty to publish' },
        {
          field: 'questions[1].options',
          issue: 'a choice question needs at least 2 options to publish',
        },
        {
          field: 'questions[2].options',
          issue: 'a choice question needs at least 2 options to publish',
        },
      ]);
    });

    it('reports both title and questions when both are empty', () => {
      const failures = publishChecks({
        title: '',
        questions: [],
      });
      expect(failures).toEqual([
        { field: 'title', issue: 'must not be empty to publish' },
        { field: 'questions', issue: 'at least 1 question is required to publish' },
      ]);
    });
  });

  describe('BR-03 question lock (TEST-F02-07 TDD, AC-F02-07)', () => {
    const lockedChanges: SurveyChangeKind[] = [
      'ADD_QUESTION',
      'REMOVE_QUESTION',
      'REORDER_QUESTIONS',
      'CHANGE_QUESTION_TEXT',
      'CHANGE_QUESTION_TYPE',
      'CHANGE_QUESTION_REQUIRED',
      'ADD_OPTION',
      'REMOVE_OPTION',
      'CHANGE_OPTION',
      'CHANGE_MODE',
    ];

    const metadataChanges: SurveyChangeKind[] = [
      'CHANGE_TITLE',
      'CHANGE_DESCRIPTION',
    ];

    it('allows every change when survey status is DRAFT', () => {
      for (const change of [...lockedChanges, ...metadataChanges]) {
        expect(checkSurveyChange('DRAFT', change)).toBe('ALLOWED');
      }
    });

    it('returns SURVEY_LOCKED for question, option, type, required, order, and mode changes when PUBLISHED', () => {
      for (const change of lockedChanges) {
        expect(checkSurveyChange('PUBLISHED', change)).toBe('SURVEY_LOCKED');
      }
    });

    it('returns SURVEY_LOCKED for question, option, type, required, order, and mode changes when CLOSED', () => {
      for (const change of lockedChanges) {
        expect(checkSurveyChange('CLOSED', change)).toBe('SURVEY_LOCKED');
      }
    });

    it('allows title and description changes when PUBLISHED or CLOSED', () => {
      for (const status of ['PUBLISHED', 'CLOSED'] as const) {
        for (const change of metadataChanges) {
          expect(checkSurveyChange(status, change)).toBe('ALLOWED');
        }
      }
    });
  });

  describe('canTransition (TEST-F02-08, AC-F02-08, BR-04)', () => {
    const statuses: SurveyStatus[] = ['DRAFT', 'PUBLISHED', 'CLOSED'];

    it('evaluates all 9 status transition pairs and allows only DRAFT->PUBLISHED and PUBLISHED->CLOSED', () => {
      const results: Array<[SurveyStatus, SurveyStatus, boolean]> = [];
      for (const from of statuses) {
        for (const to of statuses) {
          results.push([from, to, canTransition(from, to)]);
        }
      }

      expect(results).toEqual([
        ['DRAFT', 'DRAFT', false],
        ['DRAFT', 'PUBLISHED', true],
        ['DRAFT', 'CLOSED', false],
        ['PUBLISHED', 'DRAFT', false],
        ['PUBLISHED', 'PUBLISHED', false],
        ['PUBLISHED', 'CLOSED', true],
        ['CLOSED', 'DRAFT', false],
        ['CLOSED', 'PUBLISHED', false],
        ['CLOSED', 'CLOSED', false],
      ]);
    });
  });

  describe('F-05 Scheduled Close publishChecks (TEST-F05-04 TDD, AC-F05-04, FR-14, BR-04)', () => {
    const now = new Date('2026-12-01T10:00:00.000Z');

    it('passes when closeAt is null, undefined, or strictly in the future', () => {
      const baseQuestions = [{ type: 'RATING' as const, options: [] }];

      expect(
        publishChecks({ title: 'Future Survey', closeAt: null, questions: baseQuestions }, now)
      ).toEqual([]);
      expect(
        publishChecks({ title: 'No CloseAt Survey', questions: baseQuestions }, now)
      ).toEqual([]);
      expect(
        publishChecks(
          {
            title: 'Strictly Future Survey',
            closeAt: new Date('2026-12-01T10:00:00.001Z'),
            questions: baseQuestions,
          },
          now
        )
      ).toEqual([]);
    });

    it('fails naming closeAt when closeAt equals now', () => {
      const failures = publishChecks(
        {
          title: 'Boundary Survey',
          closeAt: new Date('2026-12-01T10:00:00.000Z'),
          questions: [{ type: 'RATING', options: [] }],
        },
        now
      );

      expect(failures).toEqual([
        expect.objectContaining({ field: 'closeAt' }),
      ]);
    });

    it('fails naming closeAt when closeAt is in the past', () => {
      const failures = publishChecks(
        {
          title: 'Past Close Survey',
          closeAt: new Date('2026-12-01T09:59:59.999Z'),
          questions: [{ type: 'RATING', options: [] }],
        },
        now
      );

      expect(failures).toEqual([
        expect.objectContaining({ field: 'closeAt' }),
      ]);
    });

    it('reports title, questions, and past closeAt failures together', () => {
      const failures = publishChecks(
        {
          title: '',
          closeAt: new Date('2026-11-30T10:00:00.000Z'),
          questions: [],
        },
        now
      );

      expect(failures).toEqual([
        { field: 'title', issue: 'must not be empty to publish' },
        { field: 'questions', issue: 'at least 1 question is required to publish' },
        expect.objectContaining({ field: 'closeAt' }),
      ]);
    });
  });

  describe('F-05 Post-Publish & Closed Edit Rules — checkSurveyChange (TEST-F05-02 TDD, AC-F05-02, BR-03, FR-14, FR-15)', () => {
    it('allows CHANGE_MAX_RESPONSES, CHANGE_CLOSE_AT, and CHANGE_ELIGIBILITY when DRAFT', () => {
      expect(checkSurveyChange('DRAFT', 'CHANGE_MAX_RESPONSES')).toBe('ALLOWED');
      expect(checkSurveyChange('DRAFT', 'CHANGE_CLOSE_AT')).toBe('ALLOWED');
      expect(checkSurveyChange('DRAFT', 'CHANGE_ELIGIBILITY')).toBe('ALLOWED');
    });

    it('locks maxResponses and allows closeAt and eligibility when PUBLISHED (open)', () => {
      expect(checkSurveyChange('PUBLISHED', 'CHANGE_MAX_RESPONSES')).toBe('SURVEY_LOCKED');
      expect(checkSurveyChange('PUBLISHED', 'CHANGE_CLOSE_AT')).toBe('ALLOWED');
      expect(checkSurveyChange('PUBLISHED', 'CHANGE_ELIGIBILITY')).toBe('ALLOWED');
    });

    it('locks maxResponses and rejects closeAt and eligibility with INVALID_STATE_TRANSITION when CLOSED', () => {
      expect(checkSurveyChange('CLOSED', 'CHANGE_MAX_RESPONSES')).toBe('SURVEY_LOCKED');
      expect(checkSurveyChange('CLOSED', 'CHANGE_CLOSE_AT')).toBe('INVALID_STATE_TRANSITION');
      expect(checkSurveyChange('CLOSED', 'CHANGE_ELIGIBILITY')).toBe('INVALID_STATE_TRANSITION');
    });
  });

  describe('F-06 Extended Question Types publishChecks (TEST-F06-01, AC-F06-01, BR-04)', () => {
    it('fails when MULTIPLE_CHOICE has 0 or 1 option on questions[i].options', () => {
      const zeroFail = publishChecks({
        title: 'Multi Choice Draft',
        questions: [{ type: 'MULTIPLE_CHOICE', options: [] }],
      });
      expect(zeroFail).toEqual([
        {
          field: 'questions[0].options',
          issue: 'a choice question needs at least 2 options to publish',
        },
      ]);

      const oneFail = publishChecks({
        title: 'Multi Choice Draft',
        questions: [{ type: 'MULTIPLE_CHOICE', options: [{ text: 'Only one' }] }],
      });
      expect(oneFail).toEqual([
        {
          field: 'questions[0].options',
          issue: 'a choice question needs at least 2 options to publish',
        },
      ]);
    });

    it('passes when MULTIPLE_CHOICE has 2 or 10 options and FREE_TEXT has 0 options', () => {
      expect(
        publishChecks({
          title: 'Complete Extended Survey',
          questions: [
            {
              type: 'MULTIPLE_CHOICE',
              options: [{ text: 'Lab 5' }, { text: 'Lab 6' }],
            },
            {
              type: 'FREE_TEXT',
              options: [],
            },
          ],
        })
      ).toEqual([]);

      expect(
        publishChecks({
          title: 'Max Options Multi Choice',
          questions: [
            {
              type: 'MULTIPLE_CHOICE',
              options: Array.from({ length: 10 }, (_, idx) => ({ text: `Opt ${idx + 1}` })),
            },
            {
              type: 'FREE_TEXT',
            },
          ],
        })
      ).toEqual([]);
    });
  });
});
