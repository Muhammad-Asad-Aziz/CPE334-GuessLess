import { Eligibility, Prisma, QuestionType, ResponseMode, SurveyStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { effectiveStatus } from '../domain/effectiveStatus';
import { canTransition, checkSurveyChange, publishChecks } from '../domain/surveyLifecycle';
import {
  InvalidStateTransitionError,
  NotFoundError,
  SurveyLockedError,
  ValidationError,
} from '../errors';
import type {
  CreateSurveyInput,
  EligibilityInput,
  QuestionInput,
  UpdateSurveyInput,
} from '../schemas/surveySchema';

export interface SurveyOptionDto {
  id: string;
  position: number;
  text: string;
}

export interface SurveyQuestionDto {
  id: string;
  position: number;
  type: QuestionType;
  text: string;
  required: boolean;
  options: SurveyOptionDto[];
}

export interface SurveyDetailDto {
  id: string;
  title: string;
  description: string;
  mode: ResponseMode;
  status: SurveyStatus;
  eligibility: Eligibility;
  eligibleRespondentIds: string[];
  maxResponses: number | null;
  createdAt: string;
  publishedAt: string | null;
  closeAt: string | null;
  closedAt: string | null;
  responseCount: number;
  questions: SurveyQuestionDto[];
}

export interface RespondentListItemDto {
  id: string;
  displayName: string;
  email: string;
}

export interface SurveyEligibilityDto {
  surveyId: string;
  eligibility: Eligibility;
  respondentIds: string[];
}

export interface SurveyListItemDto {
  id: string;
  title: string;
  status: SurveyStatus;
  responseCount: number;
  maxResponses: number | null;
  createdAt: string;
  publishedAt: string | null;
  closeAt: string | null;
  closedAt: string | null;
}

export interface SurveyListResult {
  data: SurveyListItemDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
  };
}

const surveyDetailInclude = {
  questions: {
    orderBy: { position: 'asc' as const },
    include: {
      options: {
        orderBy: { position: 'asc' as const },
      },
    },
  },
  eligibleUsers: {
    select: { respondentId: true },
    orderBy: { respondentId: 'asc' as const },
  },
} satisfies Prisma.SurveyInclude;

type SurveyWithQuestions = Prisma.SurveyGetPayload<{
  include: typeof surveyDetailInclude;
}>;

function toSurveyDetailDto(
  survey: SurveyWithQuestions,
  responseCount: number,
  now: Date
): SurveyDetailDto {
  return {
    id: survey.id,
    title: survey.title,
    description: survey.description,
    mode: survey.mode,
    status: effectiveStatus(survey, now),
    eligibility: survey.eligibility,
    eligibleRespondentIds:
      survey.eligibility === 'SELECTED'
        ? survey.eligibleUsers.map((entry) => entry.respondentId)
        : [],
    maxResponses: survey.maxResponses,
    createdAt: survey.createdAt.toISOString(),
    publishedAt: survey.publishedAt ? survey.publishedAt.toISOString() : null,
    closeAt: survey.closeAt ? survey.closeAt.toISOString() : null,
    closedAt: survey.closedAt ? survey.closedAt.toISOString() : null,
    responseCount,
    questions: survey.questions.map((question) => ({
      id: question.id,
      position: question.position,
      type: question.type,
      text: question.text,
      required: question.required,
      options: question.options.map((option) => ({
        id: option.id,
        position: option.position,
        text: option.text,
      })),
    })),
  };
}

function mapQuestionsForCreate(questions: QuestionInput[]) {
  return questions.map((question, qIndex) => ({
    position: qIndex + 1,
    type: question.type,
    text: question.text,
    required: question.required,
    options:
      question.type === 'SINGLE_CHOICE'
        ? {
            create: question.options.map((option, oIndex) => ({
              position: oIndex + 1,
              text: option.text,
            })),
          }
        : undefined,
  }));
}

async function loadOwnSurveyWithQuestions(
  ownerId: string,
  surveyId: string
): Promise<SurveyWithQuestions | null> {
  return prisma.survey.findFirst({
    where: { id: surveyId, ownerId },
    include: surveyDetailInclude,
  });
}

export class SurveyService {
  /**
   * Creates a new DRAFT survey with ordered questions and options in one transaction.
   */
  static async create(ownerId: string, input: CreateSurveyInput): Promise<SurveyDetailDto> {
    const now = new Date();
    let closeAtDate: Date | null = null;
    if (input.closeAt !== undefined && input.closeAt !== null) {
      closeAtDate = new Date(input.closeAt);
      if (closeAtDate.getTime() <= now.getTime()) {
        throw new ValidationError('The request is not valid.', [
          { field: 'closeAt', issue: 'must be in the future' },
        ]);
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      return tx.survey.create({
        data: {
          ownerId,
          title: input.title,
          description: input.description,
          mode: 'IDENTIFIED',
          status: 'DRAFT',
          eligibility: 'ALL',
          maxResponses: input.maxResponses ?? null,
          closeAt: closeAtDate,
          questions: {
            create: mapQuestionsForCreate(input.questions),
          },
        },
        include: surveyDetailInclude,
      });
    });

    return toSurveyDetailDto(created, 0, new Date());
  }

  /**
   * Lists the caller's own surveys newest-first with SQL-computed response counts.
   */
  static async list(
    ownerId: string,
    page: number,
    pageSize: number
  ): Promise<SurveyListResult> {
    const now = new Date();
    const skip = (page - 1) * pageSize;

    const [surveys, total] = await Promise.all([
      prisma.survey.findMany({
        where: { ownerId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      prisma.survey.count({
        where: { ownerId },
      }),
    ]);

    const surveyIds = surveys.map((survey) => survey.id);
    const countsBySurvey = new Map<string, number>();

    if (surveyIds.length > 0) {
      const grouped = await prisma.response.groupBy({
        by: ['surveyId'],
        where: { surveyId: { in: surveyIds } },
        _count: { _all: true },
      });

      for (const row of grouped) {
        countsBySurvey.set(row.surveyId, row._count._all);
      }
    }

    return {
      data: surveys.map((survey) => ({
        id: survey.id,
        title: survey.title,
        status: effectiveStatus(survey, now),
        responseCount: countsBySurvey.get(survey.id) ?? 0,
        maxResponses: survey.maxResponses,
        createdAt: survey.createdAt.toISOString(),
        publishedAt: survey.publishedAt ? survey.publishedAt.toISOString() : null,
        closeAt: survey.closeAt ? survey.closeAt.toISOString() : null,
        closedAt: survey.closedAt ? survey.closedAt.toISOString() : null,
      })),
      meta: {
        page,
        pageSize,
        total,
      },
    };
  }

  /**
   * Retrieves one survey owned by the caller with ordered questions and options.
   */
  static async getById(ownerId: string, surveyId: string): Promise<SurveyDetailDto> {
    const survey = await loadOwnSurveyWithQuestions(ownerId, surveyId);
    if (!survey) {
      throw new NotFoundError('Survey not found.');
    }

    const responseCount = await prisma.response.count({
      where: { surveyId: survey.id },
    });

    return toSurveyDetailDto(survey, responseCount, new Date());
  }

  /**
   * Publishes an own DRAFT survey after verifying all BR-04 publish checks.
   */
  static async publish(ownerId: string, surveyId: string): Promise<SurveyDetailDto> {
    const now = new Date();
    const survey = await loadOwnSurveyWithQuestions(ownerId, surveyId);
    if (!survey) {
      throw new NotFoundError('Survey not found.');
    }

    const currentStatus = effectiveStatus(survey, now);
    if (!canTransition(currentStatus, 'PUBLISHED')) {
      throw new InvalidStateTransitionError('Only draft surveys can be published.');
    }

    const failures = publishChecks(survey, now);
    if (failures.length > 0) {
      throw new ValidationError('The survey cannot be published yet.', failures);
    }

    const updated = await prisma.survey.updateMany({
      where: { id: surveyId, ownerId, status: 'DRAFT' },
      data: {
        status: 'PUBLISHED',
        publishedAt: now,
      },
    });

    if (updated.count === 0) {
      throw new InvalidStateTransitionError('Only draft surveys can be published.');
    }

    return this.getById(ownerId, surveyId);
  }

  /**
   * Closes an own PUBLISHED survey while preserving all stored responses.
   */
  static async close(ownerId: string, surveyId: string): Promise<SurveyDetailDto> {
    const now = new Date();
    const survey = await loadOwnSurveyWithQuestions(ownerId, surveyId);
    if (!survey) {
      throw new NotFoundError('Survey not found.');
    }

    const currentStatus = effectiveStatus(survey, now);
    if (!canTransition(currentStatus, 'CLOSED')) {
      throw new InvalidStateTransitionError('Only published surveys can be closed.');
    }

    const updated = await prisma.survey.updateMany({
      where: { id: surveyId, ownerId, status: 'PUBLISHED' },
      data: {
        status: 'CLOSED',
        closedAt: now,
      },
    });

    if (updated.count === 0) {
      throw new InvalidStateTransitionError('Only published surveys can be closed.');
    }

    return this.getById(ownerId, surveyId);
  }

  /**
   * Edits an own survey: full atomic replacement in DRAFT (DD-17); restricted post-publish edits (BR-03, FR-14).
   */
  static async update(
    ownerId: string,
    surveyId: string,
    input: UpdateSurveyInput
  ): Promise<SurveyDetailDto> {
    const survey = await loadOwnSurveyWithQuestions(ownerId, surveyId);
    if (!survey) {
      throw new NotFoundError('Survey not found.');
    }

    const now = new Date();
    const currentEffectiveStatus = effectiveStatus(survey, now);

    if (survey.status === 'DRAFT') {
      if (input.mode === 'ANONYMOUS') {
        throw new ValidationError('The request is not valid.', [
          { field: 'mode', issue: 'is not available yet' },
        ]);
      }

      if (
        input.closeAt !== undefined &&
        input.closeAt !== null &&
        new Date(input.closeAt).getTime() <= now.getTime()
      ) {
        throw new ValidationError('The request is not valid.', [
          { field: 'closeAt', issue: 'must be in the future' },
        ]);
      }

      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Survey" WHERE id = ${surveyId}::uuid AND "ownerId" = ${ownerId}::uuid FOR UPDATE`;

        const locked = await tx.survey.findFirst({
          where: { id: surveyId, ownerId },
          select: { status: true },
        });
        if (!locked) {
          throw new NotFoundError('Survey not found.');
        }
        if (locked.status !== 'DRAFT') {
          throw new SurveyLockedError('Survey questions cannot be modified once published.');
        }

        const scalarData: Prisma.SurveyUpdateInput = {};
        if (input.title !== undefined) scalarData.title = input.title;
        if (input.description !== undefined) scalarData.description = input.description;
        if (input.mode !== undefined) scalarData.mode = input.mode;
        if (input.maxResponses !== undefined) scalarData.maxResponses = input.maxResponses;
        if (input.closeAt !== undefined) {
          scalarData.closeAt = input.closeAt === null ? null : new Date(input.closeAt);
        }

        if (Object.keys(scalarData).length > 0) {
          await tx.survey.update({
            where: { id: surveyId },
            data: scalarData,
          });
        }

        if (input.questions !== undefined) {
          await tx.question.deleteMany({
            where: { surveyId },
          });

          const createdQuestions = mapQuestionsForCreate(input.questions);
          for (const qData of createdQuestions) {
            await tx.question.create({
              data: {
                surveyId,
                ...qData,
              },
            });
          }
        }
      });

      return this.getById(ownerId, surveyId);
    }

    // Post-publication (PUBLISHED or CLOSED)
    if (
      input.questions !== undefined ||
      input.mode !== undefined ||
      input.maxResponses !== undefined
    ) {
      throw new SurveyLockedError(
        'Survey questions, response mode, and response limit cannot be modified once published.'
      );
    }

    if (input.closeAt !== undefined) {
      const closeChange = checkSurveyChange(currentEffectiveStatus, 'CHANGE_CLOSE_AT');
      if (closeChange === 'INVALID_STATE_TRANSITION') {
        throw new InvalidStateTransitionError(
          'Close date cannot be modified after a survey has closed.'
        );
      }
      if (input.closeAt !== null && new Date(input.closeAt).getTime() <= now.getTime()) {
        throw new ValidationError('The request is not valid.', [
          { field: 'closeAt', issue: 'must be in the future' },
        ]);
      }
    }

    if (input.title !== undefined && input.title.trim().length === 0) {
      throw new ValidationError('The request is not valid.', [
        { field: 'title', issue: 'must not be empty after publication' },
      ]);
    }

    const postPublishData: Prisma.SurveyUpdateInput = {};
    if (input.title !== undefined) postPublishData.title = input.title;
    if (input.description !== undefined) postPublishData.description = input.description;
    if (input.closeAt !== undefined) {
      postPublishData.closeAt = input.closeAt === null ? null : new Date(input.closeAt);
    }

    if (Object.keys(postPublishData).length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Survey" WHERE id = ${surveyId}::uuid AND "ownerId" = ${ownerId}::uuid FOR UPDATE`;

        const locked = await tx.survey.findFirst({
          where: { id: surveyId, ownerId },
          select: { status: true, closeAt: true },
        });
        if (!locked) {
          throw new NotFoundError('Survey not found.');
        }

        if (
          input.closeAt !== undefined &&
          checkSurveyChange(effectiveStatus(locked, new Date()), 'CHANGE_CLOSE_AT') ===
            'INVALID_STATE_TRANSITION'
        ) {
          throw new InvalidStateTransitionError(
            'Close date cannot be modified after a survey has closed.'
          );
        }

        await tx.survey.update({
          where: { id: surveyId },
          data: postPublishData,
        });
      });
    }

    return this.getById(ownerId, surveyId);
  }

  /**
   * Deletes an own DRAFT survey (FR-13, BR-12). Rejects PUBLISHED/CLOSED with 409 SURVEY_LOCKED.
   */
  static async deleteDraft(ownerId: string, surveyId: string): Promise<void> {
    const survey = await prisma.survey.findFirst({
      where: { id: surveyId, ownerId },
      select: { id: true, status: true },
    });

    if (!survey) {
      throw new NotFoundError('Survey not found.');
    }

    if (survey.status !== 'DRAFT') {
      throw new SurveyLockedError('Only draft surveys can be deleted.');
    }

    const deleted = await prisma.survey.deleteMany({
      where: { id: surveyId, ownerId, status: 'DRAFT' },
    });

    if (deleted.count === 0) {
      throw new SurveyLockedError('Only draft surveys can be deleted.');
    }
  }

  /**
   * Updates survey eligibility (ALL or SELECTED active respondents) while DRAFT or open PUBLISHED (FR-15, D-18).
   */
  static async updateEligibility(
    ownerId: string,
    surveyId: string,
    input: EligibilityInput
  ): Promise<SurveyEligibilityDto> {
    const now = new Date();
    const survey = await prisma.survey.findFirst({
      where: { id: surveyId, ownerId },
      select: { id: true, status: true, closeAt: true },
    });

    if (!survey) {
      throw new NotFoundError('Survey not found.');
    }

    if (checkSurveyChange(effectiveStatus(survey, now), 'CHANGE_ELIGIBILITY') !== 'ALLOWED') {
      throw new InvalidStateTransitionError(
        'Eligibility cannot be changed after a survey has closed.'
      );
    }

    const respondentIds = input.eligibility === 'SELECTED' ? (input.respondentIds ?? []) : [];
    if (input.eligibility === 'SELECTED') {
      const activeRespondents = await prisma.user.findMany({
        where: {
          id: { in: respondentIds },
          role: 'RESPONDENT',
          isActive: true,
        },
        select: { id: true },
      });

      if (activeRespondents.length !== respondentIds.length) {
        throw new ValidationError('The request is not valid.', [
          { field: 'respondentIds', issue: 'must contain only active respondent accounts' },
        ]);
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Survey" WHERE id = ${surveyId}::uuid AND "ownerId" = ${ownerId}::uuid FOR UPDATE`;

      const locked = await tx.survey.findFirst({
        where: { id: surveyId, ownerId },
        select: { status: true, closeAt: true },
      });
      if (!locked) {
        throw new NotFoundError('Survey not found.');
      }
      if (
        checkSurveyChange(effectiveStatus(locked, new Date()), 'CHANGE_ELIGIBILITY') !== 'ALLOWED'
      ) {
        throw new InvalidStateTransitionError(
          'Eligibility cannot be changed after a survey has closed.'
        );
      }

      await tx.survey.update({
        where: { id: surveyId },
        data: { eligibility: input.eligibility },
      });

      await tx.surveyEligibility.deleteMany({
        where: { surveyId },
      });

      if (input.eligibility === 'SELECTED' && respondentIds.length > 0) {
        await tx.surveyEligibility.createMany({
          data: respondentIds.map((respondentId) => ({
            surveyId,
            respondentId,
          })),
        });
      }
    });

    return {
      surveyId,
      eligibility: input.eligibility,
      respondentIds,
    };
  }

  /**
   * Lists active RESPONDENT accounts for the owner eligibility picker (FR-15).
   */
  static async listActiveRespondents(): Promise<RespondentListItemDto[]> {
    return prisma.user.findMany({
      where: {
        role: 'RESPONDENT',
        isActive: true,
      },
      orderBy: [{ displayName: 'asc' }, { email: 'asc' }],
      select: {
        id: true,
        displayName: true,
        email: true,
      },
    });
  }
}
