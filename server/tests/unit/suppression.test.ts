import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { applyAnonymousSuppression } from '../../src/domain/suppression';

const sampleQuestions = [
  { questionId: 'q1', position: 1, text: 'Rate clarity' },
  { questionId: 'q2', position: 2, text: 'Pick one' },
];

describe('Anonymous Suppression Pure Domain Rules (BR-11, BR-14)', () => {
  describe('TEST-F07-05: Anonymous results released only after close (AC-F07-05, BR-14)', () => {
    it.each([0, 1, 4, 5, 6, 100])(
      'suppresses ANONYMOUS PUBLISHED survey with SURVEY_OPEN at totalResponses = %i (BR-14 precedes BR-11)',
      (totalResponses) => {
        const result = applyAnonymousSuppression(
          {
            mode: 'ANONYMOUS',
            effectiveStatus: 'PUBLISHED',
            totalResponses,
            minResponses: 5,
          },
          sampleQuestions
        );

        expect(result).toEqual({
          suppressed: true,
          suppressionReason: 'SURVEY_OPEN',
          questions: [],
        });
      }
    );

    it('suppresses ANONYMOUS DRAFT survey with SURVEY_OPEN at totalResponses = 0', () => {
      const result = applyAnonymousSuppression(
        {
          mode: 'ANONYMOUS',
          effectiveStatus: 'DRAFT',
          totalResponses: 0,
          minResponses: 5,
        },
        sampleQuestions
      );

      expect(result).toEqual({
        suppressed: true,
        suppressionReason: 'SURVEY_OPEN',
        questions: [],
      });
    });

    it.each([5, 6])(
      'releases ANONYMOUS CLOSED survey results when totalResponses = %i >= minResponses (5)',
      (totalResponses) => {
        const result = applyAnonymousSuppression(
          {
            mode: 'ANONYMOUS',
            effectiveStatus: 'CLOSED',
            totalResponses,
            minResponses: 5,
          },
          sampleQuestions
        );

        expect(result).toEqual({
          suppressed: false,
          suppressionReason: null,
          questions: sampleQuestions,
        });
      }
    );
  });

  describe('TEST-F07-06: Small-group threshold suppression after close (AC-F07-06, BR-11)', () => {
    it.each([
      { minResponses: 5, totalResponses: 0, suppressed: true, reason: 'BELOW_THRESHOLD' as const, released: false },
      { minResponses: 5, totalResponses: 1, suppressed: true, reason: 'BELOW_THRESHOLD' as const, released: false },
      { minResponses: 5, totalResponses: 3, suppressed: true, reason: 'BELOW_THRESHOLD' as const, released: false },
      { minResponses: 5, totalResponses: 4, suppressed: true, reason: 'BELOW_THRESHOLD' as const, released: false },
      { minResponses: 5, totalResponses: 5, suppressed: false, reason: null, released: true },
      { minResponses: 5, totalResponses: 6, suppressed: false, reason: null, released: true },
      { minResponses: 3, totalResponses: 2, suppressed: true, reason: 'BELOW_THRESHOLD' as const, released: false },
      { minResponses: 3, totalResponses: 3, suppressed: false, reason: null, released: true },
      { minResponses: 1, totalResponses: 0, suppressed: true, reason: 'BELOW_THRESHOLD' as const, released: false },
      { minResponses: 1, totalResponses: 1, suppressed: false, reason: null, released: true },
    ])(
      'ANONYMOUS CLOSED min=$minResponses total=$totalResponses -> suppressed=$suppressed ($reason)',
      ({ minResponses, totalResponses, suppressed, reason, released }) => {
        const result = applyAnonymousSuppression(
          {
            mode: 'ANONYMOUS',
            effectiveStatus: 'CLOSED',
            totalResponses,
            minResponses,
          },
          sampleQuestions
        );

        expect(result).toEqual({
          suppressed,
          suppressionReason: reason,
          questions: released ? sampleQuestions : [],
        });
      }
    );
  });

  describe('IDENTIFIED mode control & pure domain isolation', () => {
    it.each([
      { effectiveStatus: 'PUBLISHED' as const, totalResponses: 0 },
      { effectiveStatus: 'PUBLISHED' as const, totalResponses: 1 },
      { effectiveStatus: 'PUBLISHED' as const, totalResponses: 4 },
      { effectiveStatus: 'PUBLISHED' as const, totalResponses: 5 },
      { effectiveStatus: 'CLOSED' as const, totalResponses: 0 },
      { effectiveStatus: 'CLOSED' as const, totalResponses: 1 },
      { effectiveStatus: 'CLOSED' as const, totalResponses: 4 },
      { effectiveStatus: 'CLOSED' as const, totalResponses: 5 },
    ])(
      'never suppresses IDENTIFIED surveys ($effectiveStatus, totalResponses=$totalResponses)',
      ({ effectiveStatus, totalResponses }) => {
        const result = applyAnonymousSuppression(
          {
            mode: 'IDENTIFIED',
            effectiveStatus,
            totalResponses,
            minResponses: 5,
          },
          sampleQuestions
        );

        expect(result).toEqual({
          suppressed: false,
          suppressionReason: null,
          questions: sampleQuestions,
        });
      }
    );

    it('has zero database, Express, HTTP, or config imports in server/src/domain/suppression.ts', () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, '../../src/domain/suppression.ts'),
        'utf8'
      );

      expect(source).not.toMatch(/@prisma\/client/);
      expect(source).not.toMatch(/from\s+['"][^'"]*prisma['"]/);
      expect(source).not.toMatch(/from\s+['"]express['"]/);
      expect(source).not.toMatch(/from\s+['"]node:http['"]|from\s+['"]http['"]/);
      expect(source).not.toMatch(/from\s+['"][^'"]*config[^'"]*['"]/);
    });
  });

  describe('TEST-F08-03 (Unit TDD): Anonymous date-filtered counts-only & suppression rules (AC-F08-03, FR-19, BR-11, BR-14)', () => {
    type DailyCountItem = { day: string; count: number };
    type ExtendedSuppressionInput = {
      mode: 'IDENTIFIED' | 'ANONYMOUS';
      effectiveStatus: 'DRAFT' | 'PUBLISHED' | 'CLOSED';
      totalResponses: number;
      minResponses: number;
      isDateFiltered?: boolean;
    };
    type ExtendedSuppressedSummaryResult<TQuestion> = {
      suppressed: boolean;
      suppressionReason: 'SURVEY_OPEN' | 'BELOW_THRESHOLD' | null;
      countsOnly: boolean;
      dailyCounts: DailyCountItem[];
      questions: TQuestion[];
    };

    const applyExtendedSuppression = applyAnonymousSuppression as unknown as <TQuestion>(
      input: ExtendedSuppressionInput,
      questions?: readonly TQuestion[],
      dailyCounts?: readonly DailyCountItem[]
    ) => ExtendedSuppressedSummaryResult<TQuestion>;

    const sampleDailyCounts: DailyCountItem[] = [
      { day: '2026-11-28', count: 2 },
      { day: '2026-11-29', count: 4 },
    ];

    it('suppresses open ANONYMOUS survey with SURVEY_OPEN, countsOnly: false, dailyCounts: [], questions: [] even when filtered', () => {
      const result = applyExtendedSuppression(
        {
          mode: 'ANONYMOUS',
          effectiveStatus: 'PUBLISHED',
          totalResponses: 6,
          minResponses: 5,
          isDateFiltered: true,
        },
        sampleQuestions,
        sampleDailyCounts
      );

      expect(result).toEqual({
        suppressed: true,
        suppressionReason: 'SURVEY_OPEN',
        countsOnly: false,
        dailyCounts: [],
        questions: [],
      });
    });

    it('suppresses closed ANONYMOUS survey below threshold with BELOW_THRESHOLD, countsOnly: false, dailyCounts: [], questions: [] even when filtered', () => {
      const result = applyExtendedSuppression(
        {
          mode: 'ANONYMOUS',
          effectiveStatus: 'CLOSED',
          totalResponses: 4,
          minResponses: 5,
          isDateFiltered: true,
        },
        sampleQuestions,
        sampleDailyCounts
      );

      expect(result).toEqual({
        suppressed: true,
        suppressionReason: 'BELOW_THRESHOLD',
        countsOnly: false,
        dailyCounts: [],
        questions: [],
      });
    });

    it('returns countsOnly: true, populated dailyCounts, and questions: [] for closed ANONYMOUS >= threshold when isDateFiltered is true (BR-14)', () => {
      const result = applyExtendedSuppression(
        {
          mode: 'ANONYMOUS',
          effectiveStatus: 'CLOSED',
          totalResponses: 6,
          minResponses: 5,
          isDateFiltered: true,
        },
        sampleQuestions,
        sampleDailyCounts
      );

      expect(result).toEqual({
        suppressed: false,
        suppressionReason: null,
        countsOnly: true,
        dailyCounts: sampleDailyCounts,
        questions: [],
      });
    });

    it('releases full questions and dailyCounts with countsOnly: false for closed ANONYMOUS >= threshold when unfiltered', () => {
      const result = applyExtendedSuppression(
        {
          mode: 'ANONYMOUS',
          effectiveStatus: 'CLOSED',
          totalResponses: 6,
          minResponses: 5,
          isDateFiltered: false,
        },
        sampleQuestions,
        sampleDailyCounts
      );

      expect(result).toEqual({
        suppressed: false,
        suppressionReason: null,
        countsOnly: false,
        dailyCounts: sampleDailyCounts,
        questions: sampleQuestions,
      });
    });

    it.each(['PUBLISHED', 'CLOSED'] as const)(
      'releases full questions and dailyCounts with countsOnly: false for IDENTIFIED (%s) even when date-filtered',
      (effectiveStatus) => {
        const result = applyExtendedSuppression(
          {
            mode: 'IDENTIFIED',
            effectiveStatus,
            totalResponses: 2,
            minResponses: 5,
            isDateFiltered: true,
          },
          sampleQuestions,
          sampleDailyCounts
        );

        expect(result).toEqual({
          suppressed: false,
          suppressionReason: null,
          countsOnly: false,
          dailyCounts: sampleDailyCounts,
          questions: sampleQuestions,
        });
      }
    );
  });
});
