import { formatBangkokIso } from './calendarDay';
import type { SummaryQuestionResult } from './summaryMath';
import type { DailyCountItem, ResponseMode, SuppressionReason } from './suppression';
import type { SurveyStatus } from './surveyLifecycle';

export interface SummaryCsvInput {
  surveyId: string;
  title: string;
  status: SurveyStatus;
  mode: ResponseMode;
  totalResponses: number;
  suppressed: boolean;
  suppressionReason: SuppressionReason;
  countsOnly: boolean;
  dailyCounts: ReadonlyArray<DailyCountItem>;
  questions: ReadonlyArray<SummaryQuestionResult>;
}

export interface ResponsesCsvQuestionInput {
  id: string;
  position: number;
  text: string;
  type: 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE' | 'RATING' | 'FREE_TEXT';
}

export interface ResponsesCsvAnswerInput {
  questionId: string;
  selectedOptionTexts: ReadonlyArray<string>;
  rating: number | null;
  textValue: string | null;
}

export interface ResponsesCsvRowInput {
  responseId: string;
  respondentDisplayName: string;
  submittedAt: Date;
  answers: ReadonlyArray<ResponsesCsvAnswerInput>;
}

export interface ResponsesCsvInput {
  questions: ReadonlyArray<ResponsesCsvQuestionInput>;
  responses: ReadonlyArray<ResponsesCsvRowInput>;
}

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;
const NEEDS_QUOTING_REGEX = /[",\n\r]/;
const RATING_BUCKETS: ReadonlyArray<'1' | '2' | '3' | '4' | '5'> = ['1', '2', '3', '4', '5'];

/**
 * Neutralizes spreadsheet formula injection and applies RFC 4180 CSV cell quoting.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  const safe = FORMULA_PREFIX_REGEX.test(str) ? `'${str}` : str;
  if (NEEDS_QUOTING_REGEX.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Formats rows into an RFC 4180 CRLF-delimited CSV string.
 */
export function formatCsvDocument(
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>
): string {
  return `${rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')).join('\r\n')}\r\n`;
}

/**
 * Builds the summary CSV strictly obeying BR-10, BR-11, and BR-14 suppression and countsOnly rules.
 */
export function buildSummaryCsv(summary: SummaryCsvInput): string {
  if (summary.suppressed) {
    return formatCsvDocument([
      ['surveyId', 'title', 'mode', 'status', 'totalResponses', 'suppressed', 'suppressionReason'],
      [
        summary.surveyId,
        summary.title,
        summary.mode,
        summary.status,
        summary.totalResponses,
        'true',
        summary.suppressionReason ?? '',
      ],
    ]);
  }

  if (summary.countsOnly) {
    const header = [
      'surveyId',
      'title',
      'mode',
      'status',
      'totalResponses',
      'countsOnly',
      'day',
      'count',
    ];
    if (summary.dailyCounts.length === 0) {
      return formatCsvDocument([
        header,
        [
          summary.surveyId,
          summary.title,
          summary.mode,
          summary.status,
          summary.totalResponses,
          'true',
          '',
          '',
        ],
      ]);
    }
    return formatCsvDocument([
      header,
      ...summary.dailyCounts.map((item) => [
        summary.surveyId,
        summary.title,
        summary.mode,
        summary.status,
        summary.totalResponses,
        'true',
        item.day,
        item.count,
      ]),
    ]);
  }

  const rows: Array<Array<string | number>> = [
    [
      'questionPosition',
      'questionType',
      'questionText',
      'answered',
      'optionOrMetric',
      'countOrValue',
      'percent',
      'freeTextAnswers',
    ],
  ];

  for (const q of summary.questions) {
    if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTIPLE_CHOICE') {
      for (const opt of q.options) {
        rows.push([
          q.position,
          q.type,
          q.text,
          q.answered,
          opt.text,
          opt.count,
          opt.percent === null ? '' : opt.percent.toFixed(1),
          '',
        ]);
      }
    } else if (q.type === 'RATING') {
      rows.push([
        q.position,
        'RATING',
        q.text,
        q.answered,
        'mean',
        q.mean === null ? '' : q.mean.toFixed(2),
        '',
        '',
      ]);
      for (const bucket of RATING_BUCKETS) {
        rows.push([
          q.position,
          'RATING',
          q.text,
          q.answered,
          `rating_${bucket}`,
          q.distribution[bucket],
          '',
          '',
        ]);
      }
    } else if (q.type === 'FREE_TEXT') {
      rows.push([
        q.position,
        'FREE_TEXT',
        q.text,
        q.answered,
        'free_text',
        q.answered,
        '',
        q.answers.join('; '),
      ]);
    }
  }

  return formatCsvDocument(rows);
}

/**
 * Builds the individual responses CSV for IDENTIFIED surveys.
 */
export function buildResponsesCsv(input: ResponsesCsvInput): string {
  const orderedQuestions = [...input.questions].sort((a, b) => a.position - b.position);
  const header = [
    'responseId',
    'respondentDisplayName',
    'submittedAt',
    ...orderedQuestions.map((q) => `Q${q.position}: ${q.text}`),
  ];

  const rows: Array<Array<string>> = [header];

  for (const resp of input.responses) {
    const answerMap = new Map(resp.answers.map((a) => [a.questionId, a]));
    const questionCells = orderedQuestions.map((q) => {
      const ans = answerMap.get(q.id);
      if (!ans) return '';
      if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTIPLE_CHOICE') {
        return ans.selectedOptionTexts.join('; ');
      }
      if (q.type === 'RATING') {
        return ans.rating !== null ? String(ans.rating) : '';
      }
      return ans.textValue ?? '';
    });

    rows.push([
      resp.responseId,
      resp.respondentDisplayName,
      formatBangkokIso(resp.submittedAt),
      ...questionCells,
    ]);
  }

  return formatCsvDocument(rows);
}
