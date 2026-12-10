import { Prisma, ResponseMode, SurveyStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { getConfig, loadConfig } from '../config/env';
import { parseBangkokDateRange } from '../domain/calendarDay';
import { effectiveStatus } from '../domain/effectiveStatus';
import {
  applyAnonymousSuppression,
  type DailyCountItem,
  type SuppressionReason,
} from '../domain/suppression';
import {
  buildSummary,
  type RatingBucket,
  type SummaryQuestionInput,
  type SummaryQuestionResult,
} from '../domain/summaryMath';
import { NotFoundError, SurveyNotPublishedError, ValidationError } from '../errors';

export interface SurveySummaryDto {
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
  questions: SummaryQuestionResult[];
}

export interface SummaryDateFilterInput {
  from?: string;
  to?: string;
}

const VALID_RATING_BUCKETS = new Set<string>(['1', '2', '3', '4', '5']);

function buildSubmittedDayFilter(
  fromDate: Date | null,
  toDate: Date | null
): Prisma.DateTimeFilter | undefined {
  if (!fromDate && !toDate) return undefined;
  return {
    ...(fromDate ? { gte: fromDate } : {}),
    ...(toDate ? { lte: toDate } : {}),
  };
}

async function fetchChoiceAnswerCounts(
  questionIds: string[],
  submittedDayFilter?: Prisma.DateTimeFilter
) {
  if (questionIds.length === 0) return [];
  return prisma.answer.groupBy({
    by: ['questionId'],
    where: {
      questionId: { in: questionIds },
      ...(submittedDayFilter ? { response: { submittedDay: submittedDayFilter } } : {}),
    },
    _count: { _all: true },
  });
}

async function fetchChoiceOptionCounts(
  optionIds: string[],
  submittedDayFilter?: Prisma.DateTimeFilter
) {
  if (optionIds.length === 0) return [];
  return prisma.answerSelection.groupBy({
    by: ['optionId'],
    where: {
      optionId: { in: optionIds },
      ...(submittedDayFilter
        ? { answer: { response: { submittedDay: submittedDayFilter } } }
        : {}),
    },
    _count: { _all: true },
  });
}

async function fetchRatingAggregates(
  questionIds: string[],
  submittedDayFilter?: Prisma.DateTimeFilter
) {
  if (questionIds.length === 0) return [];
  return prisma.answer.groupBy({
    by: ['questionId', 'ratingValue'],
    where: {
      questionId: { in: questionIds },
      ratingValue: { not: null },
      ...(submittedDayFilter ? { response: { submittedDay: submittedDayFilter } } : {}),
    },
    _count: { _all: true },
    _sum: { ratingValue: true },
  });
}

async function fetchFreeTextAnswers(
  questionIds: string[],
  isAnonymous: boolean,
  submittedDayFilter?: Prisma.DateTimeFilter
) {
  if (questionIds.length === 0) return [];
  return prisma.answer.findMany({
    where: {
      questionId: { in: questionIds },
      textValue: { not: null },
      ...(submittedDayFilter ? { response: { submittedDay: submittedDayFilter } } : {}),
    },
    select: {
      questionId: true,
      textValue: true,
    },
    orderBy: isAnonymous ? { textValue: 'asc' } : { id: 'asc' },
  });
}

export class SummaryService {
  /**
   * Computes aggregate summary results for an owner's published or closed survey using SQL aggregates,
   * supporting inclusive Asia/Bangkok date filtering and BR-11/BR-14 anonymous rules.
   */
  static async getSummary(
    ownerId: string,
    surveyId: string,
    range?: SummaryDateFilterInput
  ): Promise<SurveySummaryDto> {
    const parsedRange = parseBangkokDateRange(range ?? {});
    if (!parsedRange.ok) {
      throw new ValidationError('The request is not valid.', parsedRange.errors);
    }

    const survey = await prisma.survey.findFirst({
      where: { id: surveyId, ownerId },
      select: {
        id: true,
        title: true,
        status: true,
        mode: true,
        maxResponses: true,
        closeAt: true,
        questions: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            position: true,
            text: true,
            type: true,
            options: {
              orderBy: { position: 'asc' },
              select: {
                id: true,
                position: true,
                text: true,
              },
            },
          },
        },
      },
    });

    if (!survey) {
      throw new NotFoundError('Survey not found.');
    }

    if (survey.status === 'DRAFT') {
      throw new SurveyNotPublishedError('Survey has not been published.');
    }

    const status = effectiveStatus(survey, new Date());
    const totalSurveyResponses = await prisma.response.count({
      where: { surveyId: survey.id },
    });

    const minResponses =
      process.env.NODE_ENV === 'test' && process.env.ANON_MIN_RESPONSES !== undefined
        ? loadConfig().ANON_MIN_RESPONSES
        : getConfig().ANON_MIN_RESPONSES;

    const preSuppression = applyAnonymousSuppression(
      {
        mode: survey.mode,
        effectiveStatus: status,
        totalResponses: totalSurveyResponses,
        minResponses,
        isDateFiltered: parsedRange.isDateFiltered,
      },
      [],
      []
    );

    if (preSuppression.suppressed) {
      return {
        surveyId: survey.id,
        title: survey.title,
        status,
        mode: survey.mode,
        totalResponses: totalSurveyResponses,
        maxResponses: survey.maxResponses,
        suppressed: preSuppression.suppressed,
        suppressionReason: preSuppression.suppressionReason,
        countsOnly: false,
        dailyCounts: [],
        questions: [],
      };
    }

    const submittedDayFilter = buildSubmittedDayFilter(
      parsedRange.fromDate,
      parsedRange.toDate
    );

    const dailyGroups = await prisma.response.groupBy({
      by: ['submittedDay'],
      where: {
        surveyId: survey.id,
        ...(submittedDayFilter ? { submittedDay: submittedDayFilter } : {}),
      },
      _count: { _all: true },
      orderBy: { submittedDay: 'asc' },
    });

    const dailyCounts: DailyCountItem[] = dailyGroups.map((row) => ({
      day: row.submittedDay.toISOString().slice(0, 10),
      count: row._count._all,
    }));

    const effectiveTotalResponses = parsedRange.isDateFiltered
      ? dailyCounts.reduce((acc, item) => acc + item.count, 0)
      : totalSurveyResponses;

    if (preSuppression.countsOnly) {
      const visibility = applyAnonymousSuppression(
        {
          mode: survey.mode,
          effectiveStatus: status,
          totalResponses: totalSurveyResponses,
          minResponses,
          isDateFiltered: parsedRange.isDateFiltered,
        },
        [],
        dailyCounts
      );

      return {
        surveyId: survey.id,
        title: survey.title,
        status,
        mode: survey.mode,
        totalResponses: effectiveTotalResponses,
        maxResponses: survey.maxResponses,
        suppressed: visibility.suppressed,
        suppressionReason: visibility.suppressionReason,
        countsOnly: visibility.countsOnly,
        dailyCounts: visibility.dailyCounts,
        questions: visibility.questions,
      };
    }

    const summaryQuestions: SummaryQuestionInput[] = [];
    const choiceQuestionIds: string[] = [];
    const choiceOptionIds: string[] = [];
    const optionToQuestionId = new Map<string, string>();
    const ratingQuestionIds: string[] = [];
    const freeTextQuestionIds: string[] = [];

    for (const q of survey.questions) {
      if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTIPLE_CHOICE') {
        choiceQuestionIds.push(q.id);
        for (const opt of q.options) {
          choiceOptionIds.push(opt.id);
          optionToQuestionId.set(opt.id, q.id);
        }
        summaryQuestions.push({
          id: q.id,
          position: q.position,
          text: q.text,
          type: q.type,
          options: q.options,
        });
      } else if (q.type === 'RATING') {
        ratingQuestionIds.push(q.id);
        summaryQuestions.push({
          id: q.id,
          position: q.position,
          text: q.text,
          type: 'RATING',
        });
      } else if (q.type === 'FREE_TEXT') {
        freeTextQuestionIds.push(q.id);
        summaryQuestions.push({
          id: q.id,
          position: q.position,
          text: q.text,
          type: 'FREE_TEXT',
        });
      }
    }

    const isAnonymous = survey.mode === 'ANONYMOUS';
    const [choiceAnswerCounts, choiceOptionCounts, ratingGroups, freeTextRows] =
      await Promise.all([
        fetchChoiceAnswerCounts(choiceQuestionIds, submittedDayFilter),
        fetchChoiceOptionCounts(choiceOptionIds, submittedDayFilter),
        fetchRatingAggregates(ratingQuestionIds, submittedDayFilter),
        fetchFreeTextAnswers(freeTextQuestionIds, isAnonymous, submittedDayFilter),
      ]);

    const choiceByQuestionId: Record<
      string,
      { answered: number; optionCounts: Record<string, number> }
    > = {};
    for (const qId of choiceQuestionIds) {
      choiceByQuestionId[qId] = { answered: 0, optionCounts: {} };
    }
    for (const row of choiceAnswerCounts) {
      if (choiceByQuestionId[row.questionId]) {
        choiceByQuestionId[row.questionId].answered = row._count._all;
      }
    }
    for (const row of choiceOptionCounts) {
      const qId = optionToQuestionId.get(row.optionId);
      if (qId && choiceByQuestionId[qId]) {
        choiceByQuestionId[qId].optionCounts[row.optionId] = row._count._all;
      }
    }

    const ratingByQuestionId: Record<
      string,
      { answered: number; sum: number; distribution: Partial<Record<RatingBucket, number>> }
    > = {};
    for (const qId of ratingQuestionIds) {
      ratingByQuestionId[qId] = { answered: 0, sum: 0, distribution: {} };
    }
    for (const row of ratingGroups) {
      if (row.ratingValue === null) continue;
      const bucketStr = String(row.ratingValue);
      if (!VALID_RATING_BUCKETS.has(bucketStr)) continue;
      const bucket = bucketStr as RatingBucket;
      const entry = ratingByQuestionId[row.questionId];
      if (!entry) continue;
      entry.answered += row._count._all;
      entry.sum += row._sum.ratingValue ?? row.ratingValue * row._count._all;
      entry.distribution[bucket] = (entry.distribution[bucket] ?? 0) + row._count._all;
    }

    const freeTextByQuestionId: Record<string, { answered: number; answers: string[] }> = {};
    for (const qId of freeTextQuestionIds) {
      freeTextByQuestionId[qId] = { answered: 0, answers: [] };
    }
    for (const row of freeTextRows) {
      if (row.textValue === null) continue;
      const entry = freeTextByQuestionId[row.questionId];
      if (!entry) continue;
      entry.answered += 1;
      entry.answers.push(row.textValue);
    }

    const computed = buildSummary(summaryQuestions, {
      totalResponses: effectiveTotalResponses,
      choiceByQuestionId,
      ratingByQuestionId,
      freeTextByQuestionId,
      sortFreeTextAlphabetically: isAnonymous,
    });

    const visibility = applyAnonymousSuppression(
      {
        mode: survey.mode,
        effectiveStatus: status,
        totalResponses: totalSurveyResponses,
        minResponses,
        isDateFiltered: parsedRange.isDateFiltered,
      },
      computed.questions,
      dailyCounts
    );

    return {
      surveyId: survey.id,
      title: survey.title,
      status,
      mode: survey.mode,
      totalResponses: computed.totalResponses,
      maxResponses: survey.maxResponses,
      suppressed: visibility.suppressed,
      suppressionReason: visibility.suppressionReason,
      countsOnly: visibility.countsOnly,
      dailyCounts: visibility.dailyCounts,
      questions: visibility.questions,
    };
  }
}
