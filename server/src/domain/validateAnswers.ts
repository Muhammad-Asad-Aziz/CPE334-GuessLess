export type QuestionType = 'SINGLE_CHOICE' | 'RATING' | 'MULTIPLE_CHOICE' | 'FREE_TEXT';

export interface AnswerItemInput {
  questionId: string;
  optionIds?: string[];
  rating?: number;
  text?: string;
}

export interface QuestionForValidation {
  id: string;
  position: number;
  type: QuestionType;
  required: boolean;
  options: Array<{
    id: string;
    position: number;
  }>;
}

export interface SurveyForValidation {
  id: string;
  questions: QuestionForValidation[];
}

export interface AnswerValidationError {
  field?: string;
  issue: string;
}

export interface ValidationResult {
  isValid: boolean;
  errors: AnswerValidationError[];
}

/**
 * Validates respondent answer submission according to BR-06 rules.
 * Pure domain function: ZERO database or HTTP imports.
 *
 * Rules:
 * - Missing required question -> field: "answers", issue: "question <position> is required"
 * - questionId not in survey -> field: "answers[i].questionId"
 * - question answered more than once -> field: "answers[i].questionId"
 * - SINGLE_CHOICE: optionIds count != 1 or has rating/text or option not in question -> field: "answers[i].optionIds"
 * - MULTIPLE_CHOICE: optionIds empty/duplicate/foreign or has rating/text -> field: "answers[i].optionIds"
 * - RATING: rating not integer 1-5 or has optionIds/text -> field: "answers[i].rating"
 * - FREE_TEXT: text missing/non-string, >1000 chars, whitespace-only when required, or has optionIds/rating -> field: "answers[i].text"
 * - Optional questions may be omitted; answers: [] valid only if survey has zero required questions.
 */
export function validateAnswers(
  survey: SurveyForValidation,
  answers: AnswerItemInput[]
): ValidationResult {
  const errors: AnswerValidationError[] = [];
  const questionMap = new Map<string, QuestionForValidation>();

  for (const q of survey.questions) {
    questionMap.set(q.id, q);
  }

  // Track which questions are answered and which questionIds appear
  const answeredQuestionIds = new Set<string>();
  const seenQuestionIndices = new Map<string, number>();

  answers.forEach((ans, index) => {
    const qField = `answers[${index}].questionId`;
    const targetQuestion = questionMap.get(ans.questionId);

    if (!targetQuestion) {
      errors.push({
        field: qField,
        issue: `Question ${ans.questionId} does not belong to this survey.`,
      });
      return;
    }

    if (seenQuestionIndices.has(ans.questionId)) {
      errors.push({
        field: qField,
        issue: `Question ${targetQuestion.position} is answered more than once (duplicate questionId).`,
      });
      return;
    }

    seenQuestionIndices.set(ans.questionId, index);
    answeredQuestionIds.add(ans.questionId);

    // Type-specific answer validations
    if (targetQuestion.type === 'SINGLE_CHOICE') {
      const optField = `answers[${index}].optionIds`;

      if (
        ans.rating !== undefined ||
        ans.text !== undefined ||
        !ans.optionIds ||
        !Array.isArray(ans.optionIds) ||
        ans.optionIds.length !== 1
      ) {
        errors.push({
          field: optField,
          issue: 'Single-choice question requires exactly 1 selected option and no rating or text.',
        });
      } else {
        const selectedOptionId = ans.optionIds[0];
        const validOption = targetQuestion.options.some((o) => o.id === selectedOptionId);
        if (!validOption) {
          errors.push({
            field: optField,
            issue: "Selected option is not one of that question's options.",
          });
        }
      }
    } else if (targetQuestion.type === 'MULTIPLE_CHOICE') {
      const optField = `answers[${index}].optionIds`;

      if (
        ans.rating !== undefined ||
        ans.text !== undefined ||
        !ans.optionIds ||
        !Array.isArray(ans.optionIds) ||
        ans.optionIds.length < 1
      ) {
        errors.push({
          field: optField,
          issue: 'Multiple-choice question requires at least 1 selected option and no rating or text.',
        });
      } else if (new Set(ans.optionIds).size !== ans.optionIds.length) {
        errors.push({
          field: optField,
          issue: 'Duplicate option IDs are not allowed for a multiple-choice question.',
        });
      } else {
        const validOptionIds = new Set(targetQuestion.options.map((o) => o.id));
        if (!ans.optionIds.every((id) => validOptionIds.has(id))) {
          errors.push({
            field: optField,
            issue: "Selected option is not one of that question's options.",
          });
        }
      }
    } else if (targetQuestion.type === 'RATING') {
      const ratField = `answers[${index}].rating`;

      if (
        ans.optionIds !== undefined ||
        ans.text !== undefined ||
        ans.rating === undefined ||
        typeof ans.rating !== 'number' ||
        !Number.isInteger(ans.rating) ||
        ans.rating < 1 ||
        ans.rating > 5
      ) {
        errors.push({
          field: ratField,
          issue: 'Rating must be an integer from 1 to 5 and have no optionIds or text.',
        });
      }
    } else if (targetQuestion.type === 'FREE_TEXT') {
      const textField = `answers[${index}].text`;

      if (
        ans.optionIds !== undefined ||
        ans.rating !== undefined ||
        ans.text === undefined ||
        typeof ans.text !== 'string'
      ) {
        errors.push({
          field: textField,
          issue: 'Free-text question requires a text string and no optionIds or rating.',
        });
      } else if (ans.text.length > 1000) {
        errors.push({
          field: textField,
          issue: 'Free-text answer must be at most 1,000 characters.',
        });
      } else if (targetQuestion.required && ans.text.trim().length < 1) {
        errors.push({
          field: textField,
          issue: 'Free-text answer must contain at least 1 non-whitespace character.',
        });
      }
    }
  });

  // Check required questions are all answered
  for (const q of survey.questions) {
    if (q.required && !answeredQuestionIds.has(q.id)) {
      errors.push({
        field: 'answers',
        issue: `Question ${q.position} is required.`,
      });
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}
