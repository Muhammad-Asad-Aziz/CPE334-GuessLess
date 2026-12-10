import { QuestionType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { NotFoundError, SurveyNotPublishedError } from '../errors';

export interface SurveyResponseListItemDto {
  responseId: string;
  respondentDisplayName: string;
  submittedAt: Date | null;
}

export interface SurveyResponseAnswerDto {
  questionId: string;
  position: number;
  text: string;
  type: QuestionType;
  selectedOptions: Array<{ id: string; text: string }>;
  rating: number | null;
  textValue: string | null;
}

export interface SurveyResponseDetailDto {
  responseId: string;
  surveyId: string;
  respondentDisplayName: string;
  submittedAt: Date | null;
  answers: SurveyResponseAnswerDto[];
}

export class AnalyticsService {
  /**
   * FR-18: Lists paginated individual responses for an owner's published/closed IDENTIFIED survey.
   * Rejects DRAFT with 409 SURVEY_NOT_PUBLISHED and ANONYMOUS with 404 NOT_FOUND.
   */
  static async listSurveyResponses(
    ownerId: string,
    surveyId: string,
    page: number = 1,
    pageSize: number = 20
  ): Promise<{
    data: SurveyResponseListItemDto[];
    meta: { page: number; pageSize: number; total: number };
  }> {
    const survey = await prisma.survey.findFirst({
      where: { id: surveyId, ownerId },
      select: {
        id: true,
        status: true,
        mode: true,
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

    const where = { surveyId: survey.id };
    const [total, rows] = await Promise.all([
      prisma.response.count({ where }),
      prisma.response.findMany({
        where,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          submittedAt: true,
          respondent: {
            select: {
              displayName: true,
            },
          },
        },
      }),
    ]);

    return {
      data: rows.map((row) => ({
        responseId: row.id,
        respondentDisplayName: row.respondent?.displayName ?? 'Unknown',
        submittedAt: row.submittedAt,
      })),
      meta: {
        page,
        pageSize,
        total,
      },
    };
  }

  /**
   * FR-18: Retrieves one individual response and ordered answers for an owner's IDENTIFIED survey.
   */
  static async getSurveyResponseDetail(
    ownerId: string,
    surveyId: string,
    responseId: string
  ): Promise<SurveyResponseDetailDto> {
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

    const response = await prisma.response.findFirst({
      where: {
        id: responseId,
        surveyId: survey.id,
      },
      select: {
        id: true,
        surveyId: true,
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
                    id: true,
                    text: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!response) {
      throw new NotFoundError('Response not found.');
    }

    const answerMap = new Map(response.answers.map((ans) => [ans.questionId, ans]));
    const answers: SurveyResponseAnswerDto[] = survey.questions.map((q) => {
      const ans = answerMap.get(q.id);
      return {
        questionId: q.id,
        position: q.position,
        text: q.text,
        type: q.type,
        selectedOptions:
          ans?.selections.map((sel) => ({
            id: sel.option.id,
            text: sel.option.text,
          })) ?? [],
        rating: ans?.ratingValue ?? null,
        textValue: ans?.textValue ?? null,
      };
    });

    return {
      responseId: response.id,
      surveyId: response.surveyId,
      respondentDisplayName: response.respondent?.displayName ?? 'Unknown',
      submittedAt: response.submittedAt,
      answers,
    };
  }
}
