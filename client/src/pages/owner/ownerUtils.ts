import type { ApiErrorDetail } from '../../lib/apiClient';

export type SurveyStatus = 'DRAFT' | 'PUBLISHED' | 'CLOSED';
export type ResponseMode = 'IDENTIFIED' | 'ANONYMOUS';
export type QuestionType = 'SINGLE_CHOICE' | 'RATING' | 'MULTIPLE_CHOICE' | 'FREE_TEXT';

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  SINGLE_CHOICE: 'Single choice',
  MULTIPLE_CHOICE: 'Multiple choice',
  RATING: 'Rating 1–5',
  FREE_TEXT: 'Free text',
};

export function isChoiceQuestionType(type: QuestionType): boolean {
  return type === 'SINGLE_CHOICE' || type === 'MULTIPLE_CHOICE';
}

export interface SurveyListItem {
  id: string;
  title: string;
  mode: ResponseMode;
  status: SurveyStatus;
  responseCount: number;
  maxResponses: number | null;
  createdAt: string;
  publishedAt: string | null;
  closeAt: string | null;
  closedAt: string | null;
}

export interface SurveyOptionDetail {
  id: string;
  position: number;
  text: string;
}

export interface SurveyQuestionDetail {
  id: string;
  position: number;
  type: QuestionType;
  text: string;
  required: boolean;
  options: SurveyOptionDetail[];
}

export interface SurveyDetail {
  id: string;
  title: string;
  description: string;
  mode: ResponseMode;
  status: SurveyStatus;
  eligibility: 'ALL' | 'SELECTED';
  eligibleRespondentIds?: string[];
  maxResponses: number | null;
  createdAt: string;
  publishedAt: string | null;
  closeAt: string | null;
  closedAt: string | null;
  responseCount: number;
  questions: SurveyQuestionDetail[];
}

export interface RespondentOption {
  id: string;
  displayName: string;
  email: string;
}

export interface SummaryOptionItem {
  optionId: string;
  text: string;
  count: number;
  percent: number | null;
}

export type SummaryQuestionItem =
  | {
      questionId: string;
      position: number;
      text: string;
      type: 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE';
      answered: number;
      options: SummaryOptionItem[];
    }
  | {
      questionId: string;
      position: number;
      text: string;
      type: 'RATING';
      answered: number;
      mean: number | null;
      distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
    }
  | {
      questionId: string;
      position: number;
      text: string;
      type: 'FREE_TEXT';
      answered: number;
      answers: string[];
    };

export type SuppressionReason = 'SURVEY_OPEN' | 'BELOW_THRESHOLD' | null;

export interface DailyCountItem {
  day: string;
  count: number;
}

export interface SurveySummaryData {
  surveyId: string;
  title: string;
  status: SurveyStatus;
  mode: ResponseMode;
  totalResponses: number;
  maxResponses: number | null;
  suppressed: boolean;
  suppressionReason: SuppressionReason;
  countsOnly: boolean;
  dailyCounts: DailyCountItem[];
  questions: SummaryQuestionItem[];
}

export interface IndividualResponseListItem {
  responseId: string;
  respondentDisplayName: string;
  submittedAt: string | null;
}

export interface IndividualResponseAnswerItem {
  questionId: string;
  position: number;
  text: string;
  type: QuestionType;
  selectedOptions: Array<{ id: string; text: string }>;
  rating: number | null;
  textValue: string | null;
}

export interface IndividualResponseDetail {
  responseId: string;
  surveyId: string;
  respondentDisplayName: string;
  submittedAt: string | null;
  answers: IndividualResponseAnswerItem[];
}

export const IDENTIFIED_MODE_NOTICE =
  'Identified — respondents are told that their answers are linked to their name.';

export const ANONYMOUS_MODE_NOTICE =
  'Anonymous — answers are stored without respondent identity; results unlock only after close and with at least 5 responses.';

export const MODE_BADGE_STYLES: Record<
  ResponseMode,
  { label: string; className: string }
> = {
  IDENTIFIED: {
    label: 'Identified',
    className: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
  },
  ANONYMOUS: {
    label: 'Anonymous',
    className: 'bg-indigo-50 text-indigo-800 border border-indigo-200',
  },
};

export function displaySurveyTitle(title: string): string {
  return title.trim().length > 0 ? title : 'Untitled survey';
}

const BANGKOK_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatBangkokDateTime(isoString: string | null | undefined): string {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  const parts = BANGKOK_FORMATTER.formatToParts(date);
  const lookup = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${lookup.year}-${lookup.month}-${lookup.day} ${lookup.hour}:${lookup.minute}`;
}

export function isoToBangkokDateTimeLocal(isoString: string | null | undefined): string {
  if (!isoString) {
    return '';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const parts = BANGKOK_FORMATTER.formatToParts(date);
  const lookup = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${lookup.year}-${lookup.month}-${lookup.day}T${lookup.hour}:${lookup.minute}`;
}

export function bangkokDateTimeLocalToIso(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) {
    return null;
  }
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/);
  if (!match) {
    return null;
  }
  const seconds = match[3] ?? '00';
  const parsed = new Date(`${match[1]}T${match[2]}:${seconds}+07:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

export const STATUS_BADGE_STYLES: Record<
  SurveyStatus,
  { label: string; className: string }
> = {
  DRAFT: {
    label: 'Draft',
    className: 'bg-amber-50 text-amber-800 border border-amber-200',
  },
  PUBLISHED: {
    label: 'Published',
    className: 'bg-[#EAF6EF] text-[#006B3C] border border-[#B7DFC7]',
  },
  CLOSED: {
    label: 'Closed',
    className: 'bg-gray-100 text-gray-700 border border-gray-300',
  },
};

export function normalizeFieldPath(field?: string): string {
  if (!field) {
    return '_form';
  }
  return field.replace(/\[(\d+)\]/g, '.$1');
}

export function mapDetailsToFieldErrors(
  details?: ApiErrorDetail[]
): Record<string, string> {
  const mapped: Record<string, string> = {};
  if (!details) {
    return mapped;
  }
  for (const item of details) {
    const key = normalizeFieldPath(item.field);
    if (!mapped[key]) {
      mapped[key] = item.issue;
    }
  }
  return mapped;
}
