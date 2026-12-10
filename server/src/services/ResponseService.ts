import type { Prisma, QuestionType, ResponseMode } from '@prisma/client';
import { prisma } from '../lib/prisma';
import {
  NotFoundError,
  SurveyNotOpenError,
  DuplicateResponseError,
  ValidationError,
  mapPrismaError,
} from '../errors';
import { effectiveStatus } from '../domain/effectiveStatus';
import { calendarDay } from '../domain/calendarDay';
import { validateAnswers, AnswerItemInput } from '../domain/validateAnswers';

export interface PaginationParams {
  page?: number;
  pageSize?: number;
}

interface SubmissionDetailInput {
  id: string;
  surveyId: string;
  mode: ResponseMode;
  submittedAt: Date | null;
  survey: {
    title: string;
    questions: Array<{
      id: string;
      position: number;
      text: string;
      type: QuestionType;
    }>;
  };
  answers: Array<{
    questionId: string;
    ratingValue: number | null;
    textValue: string | null;
    selections: Array<{
      option: {
        id: string;
        text: string;
      };
    }>;
  }>;
}

export class ResponseService {
  /**
   * FR-08: Browse available surveys for respondent.
   * Returns stored status PUBLISHED, closeAt null or > now, and caller eligible (ALL or in SurveyEligibility),
   * ordered newest published first, paginated, with alreadyResponded flag.
   */
  async browseAvailable(respondentId: string, { page = 1, pageSize = 20 }: PaginationParams = {}) {
    const now = new Date();
    const where = {
      status: 'PUBLISHED' as const,
      AND: [
        { OR: [{ closeAt: null }, { closeAt: { gt: now } }] },
        {
          OR: [
            { eligibility: 'ALL' as const },
            {
              eligibility: 'SELECTED' as const,
              eligibleUsers: { some: { respondentId } },
            },
          ],
        },
      ],
    };

    const [total, surveys] = await Promise.all([
      prisma.survey.count({ where }),
      prisma.survey.findMany({
        where,
        orderBy: { publishedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: {
            select: { questions: true },
          },
        },
      }),
    ]);

    // Check which surveys respondent has already participated in
    const surveyIds = surveys.map((s) => s.id);
    const participations = await prisma.participation.findMany({
      where: {
        respondentId,
        surveyId: { in: surveyIds },
      },
      select: { surveyId: true },
    });
    const participatedSurveyIds = new Set(participations.map((p) => p.surveyId));

    const data = surveys.map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      mode: s.mode,
      questionCount: s._count.questions,
      maxResponses: s.maxResponses,
      closeAt: s.closeAt,
      alreadyResponded: participatedSurveyIds.has(s.id),
    }));

    return {
      data,
      meta: {
        page,
        pageSize,
        total,
      },
    };
  }

  /**
   * FR-03, FR-08: Get survey form for taking survey.
   * Questions and options in position order.
   * DRAFT or missing -> 404; effectively CLOSED -> 409 SURVEY_NOT_OPEN.
   */
  async getSurveyForm(surveyId: string, respondentId: string) {
    const survey = await prisma.survey.findUnique({
      where: { id: surveyId },
      include: {
        questions: {
          orderBy: { position: 'asc' },
          include: {
            options: {
              orderBy: { position: 'asc' },
            },
          },
        },
        eligibleUsers: {
          where: { respondentId },
          select: { respondentId: true },
        },
      },
    });

    if (!survey || survey.status === 'DRAFT') {
      throw new NotFoundError('Survey not found.');
    }

    if (survey.eligibility === 'SELECTED' && survey.eligibleUsers.length === 0) {
      throw new NotFoundError('Survey not found.');
    }

    const now = new Date();
    if (effectiveStatus(survey, now) === 'CLOSED') {
      throw new SurveyNotOpenError('Survey is not open for responses.');
    }

    const participation = await prisma.participation.findUnique({
      where: {
        surveyId_respondentId: {
          surveyId,
          respondentId,
        },
      },
    });

    return {
      data: {
        id: survey.id,
        title: survey.title,
        description: survey.description,
        mode: survey.mode,
        maxResponses: survey.maxResponses,
        closeAt: survey.closeAt,
        alreadyResponded: Boolean(participation),
        questions: survey.questions.map((q) => ({
          id: q.id,
          position: q.position,
          type: q.type,
          text: q.text,
          required: q.required,
          options: q.options.map((o) => ({
            id: o.id,
            position: o.position,
            text: o.text,
          })),
        })),
      },
    };
  }

  /**
   * FR-03: Submit response inside ONE Prisma transaction.
   * Checks: DRAFT -> 404, effective CLOSED -> 409, existing participation -> 409,
   * validateAnswers -> 400.
   * Inserts: Participation -> Response -> Answers -> AnswerSelections.
   * Optional testAnswerWriter allows injecting simulated mid-transaction failure for rollback testing.
   */
  async submitResponse(
    surveyId: string,
    respondentId: string,
    payload: { answers: AnswerItemInput[] },
    testAnswerWriter?: (tx: Prisma.TransactionClient, responseId: string) => Promise<void>
  ) {
    return prisma.$transaction(async (tx) => {
      // 0. Acquire row lock on target Survey to serialize concurrent final-slot submissions (CHG-14, NFR-06)
      await tx.$queryRaw`SELECT id FROM "Survey" WHERE id = ${surveyId}::uuid FOR UPDATE`;

      // 1. Read survey with questions, options, and caller eligibility
      const survey = await tx.survey.findUnique({
        where: { id: surveyId },
        include: {
          questions: {
            orderBy: { position: 'asc' },
            include: {
              options: {
                orderBy: { position: 'asc' },
              },
            },
          },
          eligibleUsers: {
            where: { respondentId },
            select: { respondentId: true },
          },
        },
      });

      if (!survey || survey.status === 'DRAFT') {
        throw new NotFoundError('Survey not found.');
      }

      if (survey.eligibility === 'SELECTED' && survey.eligibleUsers.length === 0) {
        throw new NotFoundError('Survey not found.');
      }

      const now = new Date();

      // 2. Check effective status
      if (effectiveStatus(survey, now) === 'CLOSED') {
        throw new SurveyNotOpenError('Survey is not open for responses.');
      }

      // 3. Check existing participation record
      const existing = await tx.participation.findUnique({
        where: {
          surveyId_respondentId: {
            surveyId,
            respondentId,
          },
        },
      });
      if (existing) {
        throw new DuplicateResponseError('You have already submitted a response for this survey.');
      }

      // 4. Validate answers (BR-06)
      const validation = validateAnswers(survey, payload.answers);
      if (!validation.isValid) {
        throw new ValidationError('The response is not valid.', validation.errors);
      }

      // 5. Insert Participation with Bangkok calendar day
      const bangkokDayStr = calendarDay(now);
      const bangkokDate = new Date(`${bangkokDayStr}T00:00:00.000Z`);

      try {
        await tx.participation.create({
          data: {
            surveyId,
            respondentId,
            participatedDay: bangkokDate,
          },
        });
      } catch (err: unknown) {
        throw mapPrismaError(err);
      }

      // 6. Insert Response (BR-10: ANONYMOUS omits respondentId and submittedAt)
      const isAnonymous = survey.mode === 'ANONYMOUS';
      const response = await tx.response.create({
        data: {
          surveyId,
          mode: survey.mode,
          respondentId: isAnonymous ? null : respondentId,
          submittedAt: isAnonymous ? null : now,
          submittedDay: bangkokDate,
        },
      });

      // 7. Write answers and selections (or invoke injected test hook)
      if (testAnswerWriter) {
        await testAnswerWriter(tx, response.id);
      } else {
        for (const ans of payload.answers) {
          const question = survey.questions.find((q) => q.id === ans.questionId);
          if (!question) continue;

          if (question.type === 'SINGLE_CHOICE' || question.type === 'MULTIPLE_CHOICE') {
            const answerRow = await tx.answer.create({
              data: {
                responseId: response.id,
                questionId: ans.questionId,
              },
            });

            if (ans.optionIds && ans.optionIds.length > 0) {
              for (const optId of ans.optionIds) {
                await tx.answerSelection.create({
                  data: {
                    answerId: answerRow.id,
                    optionId: optId,
                  },
                });
              }
            }
          } else if (question.type === 'RATING') {
            await tx.answer.create({
              data: {
                responseId: response.id,
                questionId: ans.questionId,
                ratingValue: ans.rating,
              },
            });
          } else if (
            question.type === 'FREE_TEXT' &&
            typeof ans.text === 'string' &&
            ans.text.trim().length > 0
          ) {
            await tx.answer.create({
              data: {
                responseId: response.id,
                questionId: ans.questionId,
                textValue: ans.text,
              },
            });
          }
        }
      }

      // 8. Quota auto-closure (CHG-14, BR-02, BR-04): atomically close when stored responses reach maxResponses
      if (survey.maxResponses !== null) {
        const totalStoredResponses = await tx.response.count({
          where: { surveyId: survey.id },
        });
        if (totalStoredResponses >= survey.maxResponses) {
          await tx.survey.update({
            where: { id: survey.id },
            data: {
              status: 'CLOSED',
              closedAt: now,
            },
          });
        }
      }

      if (isAnonymous) {
        return {
          surveyId: survey.id,
          submitted: true as const,
        };
      }

      return {
        responseId: response.id,
        surveyId: survey.id,
        submittedAt: response.submittedAt,
      };
    });
  }

  /**
   * FR-09: List respondent's own responses, including closed surveys.
   * Scoped strictly by respondentId = caller.
   */
  async listMyResponses(respondentId: string, { page = 1, pageSize = 20 }: PaginationParams = {}) {
    const where = { respondentId };

    const [total, participations] = await Promise.all([
      prisma.participation.count({ where }),
      prisma.participation.findMany({
        where,
        orderBy: { participatedDay: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          survey: true,
        },
      }),
    ]);

    const identifiedSurveyIds = participations
      .filter((p) => p.survey.mode === 'IDENTIFIED')
      .map((p) => p.surveyId);
    const responses =
      identifiedSurveyIds.length > 0
        ? await prisma.response.findMany({
            where: {
              respondentId,
              surveyId: { in: identifiedSurveyIds },
            },
            select: {
              id: true,
              surveyId: true,
              submittedAt: true,
            },
          })
        : [];
    const responseMap = new Map(responses.map((r) => [r.surveyId, r]));

    const now = new Date();
    const data = participations.map((p) => {
      const participatedDay = calendarDay(p.participatedDay);
      const status = effectiveStatus(p.survey, now);

      if (p.survey.mode === 'ANONYMOUS') {
        return {
          surveyId: p.surveyId,
          title: p.survey.title,
          mode: 'ANONYMOUS' as const,
          status,
          participated: true as const,
          participatedDay,
          answersAvailable: false as const,
        };
      }

      const resp = responseMap.get(p.surveyId);
      return {
        surveyId: p.surveyId,
        title: p.survey.title,
        mode: 'IDENTIFIED' as const,
        status,
        participated: true as const,
        participatedDay,
        answersAvailable: true as const,
        responseId: resp?.id,
        submittedAt: resp?.submittedAt ?? null,
      };
    });

    return {
      data,
      meta: {
        page,
        pageSize,
        total,
      },
    };
  }

  /**
   * FR-09: Get own response by surveyId.
   * Scoped strictly by respondentId = caller.
   * For ANONYMOUS surveys, returns participation day only without querying Response (BR-10).
   */
  async getMyResponse(surveyId: string, respondentId: string) {
    const participation = await prisma.participation.findUnique({
      where: {
        surveyId_respondentId: {
          surveyId,
          respondentId,
        },
      },
      include: {
        survey: true,
      },
    });

    if (!participation) {
      throw new NotFoundError('Submission not found.');
    }

    if (participation.survey.mode === 'ANONYMOUS') {
      return {
        data: {
          surveyId: participation.surveyId,
          title: participation.survey.title,
          mode: 'ANONYMOUS' as const,
          participated: true as const,
          participatedDay: calendarDay(participation.participatedDay),
          answersAvailable: false as const,
        },
      };
    }

    const response = await prisma.response.findUnique({
      where: {
        surveyId_respondentId: {
          surveyId,
          respondentId,
        },
      },
      include: {
        survey: {
          include: {
            questions: {
              orderBy: { position: 'asc' },
              include: {
                options: {
                  orderBy: { position: 'asc' },
                },
              },
            },
          },
        },
        answers: {
          include: {
            selections: {
              orderBy: {
                option: {
                  position: 'asc',
                },
              },
              include: {
                option: true,
              },
            },
          },
        },
      },
    });

    if (!response) {
      throw new NotFoundError('Submission not found.');
    }

    return this.formatSubmissionDetail(response);
  }

  /**
   * FR-09: Get own response by responseId.
   * Scoped strictly by respondentId = caller and mode = IDENTIFIED.
   */
  async getResponseById(responseId: string, respondentId: string) {
    const response = await prisma.response.findUnique({
      where: { id: responseId },
      include: {
        survey: {
          include: {
            questions: {
              orderBy: { position: 'asc' },
              include: {
                options: {
                  orderBy: { position: 'asc' },
                },
              },
            },
          },
        },
        answers: {
          include: {
            selections: {
              orderBy: {
                option: {
                  position: 'asc',
                },
              },
              include: {
                option: true,
              },
            },
          },
        },
      },
    });

    if (!response || response.respondentId !== respondentId || response.mode !== 'IDENTIFIED') {
      throw new NotFoundError('Submission not found.');
    }

    return this.formatSubmissionDetail(response);
  }

  private formatSubmissionDetail(response: SubmissionDetailInput) {
    const answerMap = new Map(response.answers.map((a) => [a.questionId, a]));

    const formattedAnswers = response.survey.questions.map((q) => {
      const ans = answerMap.get(q.id);
      const selectedOptions =
        ans?.selections?.map((s) => ({
          id: s.option.id,
          text: s.option.text,
        })) ?? [];

      return {
        questionId: q.id,
        position: q.position,
        text: q.text,
        type: q.type,
        selectedOptions,
        rating: ans?.ratingValue ?? null,
        textValue: ans?.textValue ?? null,
      };
    });

    return {
      data: {
        responseId: response.id,
        surveyId: response.surveyId,
        title: response.survey.title,
        mode: response.mode,
        submittedAt: response.submittedAt,
        answersAvailable: true as const,
        answers: formattedAnswers,
      },
    };
  }
}

export const responseService = new ResponseService();
