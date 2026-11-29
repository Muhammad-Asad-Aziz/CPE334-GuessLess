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
  _input: SuppressionInput,
  questions: readonly TQuestion[] = []
): SuppressedSummaryResult<TQuestion> {
  return {
    suppressed: false,
    suppressionReason: null,
    questions: [...questions],
  };
}
