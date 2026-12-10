import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { parseBangkokDateRange } from '../domain/calendarDay';
import { buildResponsesCsv, buildSummaryCsv } from '../domain/csv';
import { NotFoundError, SurveyNotPublishedError, ValidationError } from '../errors';
import { SummaryService } from './SummaryService';

export interface ExportCsvParams {
  scope: 'summary' | 'responses';
  from?: string;
  to?: string;
}

export class ExportService {
  /**
   * FR-20: Exports either the aggregate summary CSV (honoring BR-10, BR-11, BR-14)
   * or individual responses CSV (IDENTIFIED published/closed surveys only).
   */
  static async exportCsv(
    ownerId: string,
    surveyId: string,
    params: ExportCsvParams
  ): Promise<{ filename: string; csv: string }> {
    if (params.scope === 'summary') {
      const summary = await SummaryService.getSummary(ownerId, surveyId, {
        from: params.from,
        to: params.to,
      });

      return {
        filename: `survey-${surveyId}-summary.csv`,
        csv: buildSummaryCsv(summary),
      };
    }

    const parsedRange = parseBangkokDateRange({
      from: params.from,
      to: params.to,
    });
    if (!parsedRange.ok) {
      throw new ValidationError('The request is not valid.', parsedRange.errors);
    }

    const survey = await prisma.survey.findFirst({
      where: { id: surveyId, ownerId },
      select: {
        id: true,
        status: true,
        mode: true,
        questions: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            position: true,
            text: true,
            type: true,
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

    if (survey.mode === 'ANONYMOUS') {
      throw new NotFoundError('Individual responses are not available for anonymous surveys.');
    }

    const submittedDayFilter: Prisma.DateTimeFilter | undefined = parsedRange.isDateFiltered
      ? {
          ...(parsedRange.fromDate ? { gte: parsedRange.fromDate } : {}),
          ...(parsedRange.toDate ? { lte: parsedRange.toDate } : {}),
        }
      : undefined;

    const responses = await prisma.response.findMany({
      where: {
        surveyId: survey.id,
        ...(submittedDayFilter ? { submittedDay: submittedDayFilter } : {}),
      },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        submittedAt: true,
        respondent: {
          select: {
            displayName: true,
          },
        },
        answers: {
          select: {
            questionId: true,
            ratingValue: true,
            textValue: true,
            selections: {
              orderBy: {
                option: {
                  position: 'asc',
                },
              },
              select: {
                option: {
                  select: {
                    text: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    const csv = buildResponsesCsv({
      questions: survey.questions,
      responses: responses.map((row) => ({
        responseId: row.id,
        respondentDisplayName: row.respondent?.displayName ?? 'Unknown',
        submittedAt: row.submittedAt ?? new Date(0),
        answers: row.answers.map((ans) => ({
          questionId: ans.questionId,
          selectedOptionTexts: ans.selections.map((sel) => sel.option.text),
          rating: ans.ratingValue,
          textValue: ans.textValue,
        })),
      })),
    });

    return {
      filename: `survey-${surveyId}-responses.csv`,
      csv,
    };
  }
}
