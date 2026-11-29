import type { SurveyStatus } from './surveyLifecycle';

export type ResponseMode = 'IDENTIFIED' | 'ANONYMOUS';

export type SuppressionReason = 'SURVEY_OPEN' | 'BELOW_THRESHOLD' | null;

export interface SuppressionInput {
  mode: ResponseMode;
  effectiveStatus: SurveyStatus;
  totalResponses: number;
  minResponses: number;
}

export interface SuppressedSummaryResult<TQuestion> {
  suppressed: boolean;
  suppressionReason: SuppressionReason;
  questions: TQuestion[];
}

/**
 * Evaluates BR-11 and BR-14 anonymous summary visibility rules.
 * Pure domain function with zero database, Express, HTTP, or config imports.
 */
export function applyAnonymousSuppression<TQuestion>(
  input: SuppressionInput,
  questions: readonly TQuestion[] = []
): SuppressedSummaryResult<TQuestion> {
  if (input.mode !== 'ANONYMOUS') {
    return {
      suppressed: false,
      suppressionReason: null,
      questions: [...questions],
    };
  }

  // BR-14 precedes BR-11: anonymous results are never released while open.
  if (input.effectiveStatus !== 'CLOSED') {
    return {
      suppressed: true,
      suppressionReason: 'SURVEY_OPEN',
      questions: [],
    };
  }

  // BR-11: small groups (< ANON_MIN_RESPONSES) are suppressed after close.
  if (input.totalResponses < input.minResponses) {
    return {
      suppressed: true,
      suppressionReason: 'BELOW_THRESHOLD',
      questions: [],
    };
  }

  return {
    suppressed: false,
    suppressionReason: null,
    questions: [...questions],
  };
}
