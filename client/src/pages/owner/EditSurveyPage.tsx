import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from 'lucide-react';
import { apiFetch, ApiClientError } from '../../lib/apiClient';
import { EmptyState } from '../../components/EmptyState';
import { ErrorBanner } from '../../components/ErrorBanner';
import { Spinner } from '../../components/Spinner';
import {
  ANONYMOUS_MODE_NOTICE,
  bangkokDateTimeLocalToIso,
  formatBangkokDateTime,
  IDENTIFIED_MODE_NOTICE,
  isChoiceQuestionType,
  isoToBangkokDateTimeLocal,
  mapDetailsToFieldErrors,
  QUESTION_TYPE_LABELS,
  STATUS_BADGE_STYLES,
  type QuestionType,
  type ResponseMode,
  type SurveyDetail,
} from './ownerUtils';

interface DraftOption {
  localId: string;
  text: string;
}

interface DraftQuestion {
  localId: string;
  type: QuestionType;
  text: string;
  required: boolean;
  options: DraftOption[];
}

const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 1000;
const MIN_MAX_RESPONSES = 1;
const MAX_MAX_RESPONSES = 1000;
const MAX_QUESTIONS = 30;
const MAX_QUESTION_TEXT_LENGTH = 300;
const MAX_OPTIONS_PER_QUESTION = 10;
const MAX_OPTION_TEXT_LENGTH = 100;

let nextEditLocalId = 1;
function createLocalId(prefix: string): string {
  nextEditLocalId += 1;
  return `${prefix}-${nextEditLocalId}`;
}

export const EditSurveyPage: React.FC = () => {
  const { surveyId } = useParams<{ surveyId: string }>();
  const navigate = useNavigate();
  const formRef = useRef<HTMLFormElement>(null);

  const [survey, setSurvey] = useState<SurveyDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ApiClientError | null>(null);
  const [genericLoadError, setGenericLoadError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<ResponseMode>('IDENTIFIED');
  const [maxResponsesInput, setMaxResponsesInput] = useState('');
  const [maxResponsesBadInput, setMaxResponsesBadInput] = useState(false);
  const [closeAtInput, setCloseAtInput] = useState('');
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<ApiClientError | null>(null);
  const [genericError, setGenericError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!surveyId) return;
    let active = true;
    setLoading(true);
    setLoadError(null);
    setGenericLoadError(null);

    apiFetch<SurveyDetail>(`/surveys/${surveyId}`)
      .then((res) => {
        if (!active) return;
        const data = res.data;
        setSurvey(data);
        setTitle(data.title);
        setDescription(data.description);
        setMode(data.mode);
        setMaxResponsesInput(data.maxResponses !== null ? String(data.maxResponses) : '');
        setCloseAtInput(isoToBangkokDateTimeLocal(data.closeAt));
        setQuestions(
          data.questions.map((q) => ({
            localId: q.id || createLocalId('q'),
            type: q.type,
            text: q.text,
            required: q.required,
            options: q.options.map((opt) => ({
              localId: opt.id || createLocalId('opt'),
              text: opt.text,
            })),
          }))
        );
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiClientError) {
          setLoadError(err);
        } else {
          setGenericLoadError('Unable to load survey for editing.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [surveyId]);

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  const addQuestion = () => {
    if (questions.length >= MAX_QUESTIONS) return;
    setQuestions((prev) => [
      ...prev,
      {
        localId: createLocalId('q'),
        type: 'SINGLE_CHOICE',
        text: '',
        required: true,
        options: [],
      },
    ]);
    clearFieldError('questions');
  };

  const removeQuestion = (index: number) => {
    setQuestions((prev) => prev.filter((_, idx) => idx !== index));
    setFieldErrors({});
  };

  const moveQuestion = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setFieldErrors({});
  };

  const updateQuestion = (index: number, patch: Partial<DraftQuestion>) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== index) return q;
        const updated = { ...q, ...patch };
        if (patch.type === 'RATING' || patch.type === 'FREE_TEXT') {
          updated.options = [];
        }
        return updated;
      })
    );
  };

  const addOption = (qIndex: number) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIndex || q.options.length >= MAX_OPTIONS_PER_QUESTION) return q;
        return {
          ...q,
          options: [...q.options, { localId: createLocalId('opt'), text: '' }],
        };
      })
    );
    clearFieldError(`questions.${qIndex}.options`);
  };

  const updateOptionText = (qIndex: number, oIndex: number, text: string) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        return {
          ...q,
          options: q.options.map((opt, j) => (j === oIndex ? { ...opt, text } : opt)),
        };
      })
    );
    clearFieldError(`questions.${qIndex}.options.${oIndex}.text`);
  };

  const removeOption = (qIndex: number, oIndex: number) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        return {
          ...q,
          options: q.options.filter((_, j) => j !== oIndex),
        };
      })
    );
    setFieldErrors({});
  };

  const validateClient = (currentSurvey: SurveyDetail): Record<string, string> => {
    const errors: Record<string, string> = {};
    const trimmedTitle = title.trim();

    if (currentSurvey.status !== 'DRAFT' && trimmedTitle.length === 0) {
      errors.title = 'Title is required after publication (1–120 characters).';
    } else if (trimmedTitle.length > MAX_TITLE_LENGTH) {
      errors.title = `Title must be at most ${MAX_TITLE_LENGTH} characters.`;
    }

    if (description.length > MAX_DESCRIPTION_LENGTH) {
      errors.description = `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters.`;
    }

    if (currentSurvey.status === 'DRAFT' || currentSurvey.status === 'PUBLISHED') {
      if (closeAtInput.trim().length > 0) {
        const iso = bangkokDateTimeLocalToIso(closeAtInput);
        if (!iso || new Date(iso).getTime() <= Date.now()) {
          errors.closeAt = 'Scheduled close date must be in the future.';
        }
      }
    }

    if (currentSurvey.status === 'DRAFT') {
      const trimmedMaxResponses = maxResponsesInput.trim();
      if (maxResponsesBadInput) {
        errors.maxResponses = 'Response limit must be a whole number from 1 to 1,000.';
      } else if (trimmedMaxResponses.length > 0) {
        const parsedMax = Number(trimmedMaxResponses);
        if (
          !Number.isInteger(parsedMax) ||
          parsedMax < MIN_MAX_RESPONSES ||
          parsedMax > MAX_MAX_RESPONSES
        ) {
          errors.maxResponses = 'Response limit must be a whole number from 1 to 1,000.';
        }
      }

      if (questions.length > MAX_QUESTIONS) {
        errors.questions = `A survey can have at most ${MAX_QUESTIONS} questions.`;
      }

      questions.forEach((q, i) => {
        const trimmedText = q.text.trim();
        if (trimmedText.length === 0) {
          errors[`questions.${i}.text`] = 'Question text is required (1–300 characters).';
        } else if (trimmedText.length > MAX_QUESTION_TEXT_LENGTH) {
          errors[`questions.${i}.text`] = `Question text must be at most ${MAX_QUESTION_TEXT_LENGTH} characters.`;
        }

        if (isChoiceQuestionType(q.type)) {
          if (q.options.length > MAX_OPTIONS_PER_QUESTION) {
            errors[`questions.${i}.options`] = `At most ${MAX_OPTIONS_PER_QUESTION} options are allowed.`;
          }
          q.options.forEach((opt, j) => {
            const trimmedOpt = opt.text.trim();
            if (trimmedOpt.length === 0) {
              errors[`questions.${i}.options.${j}.text`] =
                'Option text is required (1–100 characters).';
            } else if (trimmedOpt.length > MAX_OPTION_TEXT_LENGTH) {
              errors[`questions.${i}.options.${j}.text`] =
                `Option text must be at most ${MAX_OPTION_TEXT_LENGTH} characters.`;
            }
          });
        }
      });
    }

    return errors;
  };

  const focusFirstInvalidInput = (errors: Record<string, string>) => {
    const firstKey = Object.keys(errors)[0];
    if (!firstKey || !formRef.current) return;
    const escaped = firstKey.replace(/\./g, '-');
    const target = formRef.current.querySelector<HTMLElement>(`[data-field-key="${escaped}"]`);
    target?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!survey || isSubmitting) return;

    setApiError(null);
    setGenericError(null);

    const clientErrors = validateClient(survey);
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setTimeout(() => focusFirstInvalidInput(clientErrors), 0);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      const closeAtIso = bangkokDateTimeLocalToIso(closeAtInput);
      let payload: Record<string, unknown>;

      if (survey.status === 'DRAFT') {
        const trimmedMaxResponses = maxResponsesInput.trim();
        payload = {
          title: title.trim(),
          description,
          mode,
          maxResponses: trimmedMaxResponses === '' ? null : Number(trimmedMaxResponses),
          closeAt: closeAtIso,
          questions: questions.map((q) =>
            isChoiceQuestionType(q.type)
              ? {
                  type: q.type,
                  text: q.text.trim(),
                  required: q.required,
                  options: q.options.map((opt) => ({ text: opt.text.trim() })),
                }
              : {
                  type: q.type,
                  text: q.text.trim(),
                  required: q.required,
                }
          ),
        };
      } else if (survey.status === 'PUBLISHED') {
        payload = {
          title: title.trim(),
          description,
          closeAt: closeAtIso,
        };
      } else {
        payload = {
          title: title.trim(),
          description,
        };
      }

      const res = await apiFetch<SurveyDetail>(`/surveys/${survey.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });

      navigate(`/my-surveys/${res.data.id}`, {
        state: { flashMessage: 'Survey updated.' },
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setApiError(err);
        const mapped = mapDetailsToFieldErrors(err.details);
        setFieldErrors(mapped);
        setTimeout(() => focusFirstInvalidInput(mapped), 0);
      } else {
        setGenericError('Could not save changes. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <Spinner size="lg" label="Loading survey..." />
        <p className="mt-3 text-sm text-gray-600">Loading survey editor...</p>
      </div>
    );
  }

  if (loadError?.status === 404) {
    return (
      <div className="max-w-xl mx-auto py-12 space-y-4">
        <EmptyState
          title="Survey not found."
          description="This survey does not exist or you do not have access to it."
        />
        <div className="text-center">
          <Link to="/my-surveys" className="text-sm font-medium text-[#006B3C] hover:underline">
            &larr; Back to My Surveys
          </Link>
        </div>
      </div>
    );
  }

  if (loadError?.status === 403) {
    return (
      <div className="max-w-xl mx-auto py-12">
        <ErrorBanner
          message="You are not allowed to edit this survey."
          requestId={loadError.requestId}
        />
      </div>
    );
  }

  if (loadError || genericLoadError || !survey) {
    return (
      <div className="max-w-xl mx-auto py-12 space-y-4">
        {loadError ? (
          <ErrorBanner
            message={loadError.message}
            details={loadError.details}
            requestId={loadError.requestId}
          />
        ) : (
          <ErrorBanner message={genericLoadError ?? 'Unable to load survey.'} />
        )}
        <Link to="/my-surveys" className="text-sm font-medium text-[#006B3C] hover:underline">
          &larr; Back to My Surveys
        </Link>
      </div>
    );
  }

  const isDraft = survey.status === 'DRAFT';
  const isClosed = survey.status === 'CLOSED';
  const badge = STATUS_BADGE_STYLES[survey.status];

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <Link
          to={`/my-surveys/${survey.id}`}
          className="text-sm font-medium text-[#006B3C] hover:underline"
        >
          &larr; Back to Survey Details
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold text-gray-900">Edit Survey</h1>
          <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${badge.className}`}
          >
            {badge.label}
          </span>
        </div>
      </div>

      {!isDraft && (
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">
          <Lock className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">Questions and response mode are locked after publication.</p>
            {isClosed && (
              <p className="text-xs text-amber-800">
                Closed surveys cannot be reopened. Only title and description can be updated.
              </p>
            )}
          </div>
        </div>
      )}

      {apiError && (
        <ErrorBanner
          message={apiError.message}
          details={apiError.details}
          requestId={apiError.requestId}
        />
      )}
      {genericError && <ErrorBanner message={genericError} />}

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="space-y-6 bg-white rounded-lg border border-gray-200 p-4 sm:p-6 shadow-sm"
      >
        {isDraft && (
          <fieldset className="space-y-2.5">
            <legend className="block text-sm font-medium text-gray-900">Response mode</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                htmlFor="edit-survey-mode-identified"
                className={`flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
                  mode === 'IDENTIFIED'
                    ? 'border-[#006B3C] bg-[#EAF6EF]/70'
                    : 'border-gray-300 bg-white hover:bg-gray-50'
                }`}
              >
                <input
                  id="edit-survey-mode-identified"
                  name="mode"
                  type="radio"
                  value="IDENTIFIED"
                  checked={mode === 'IDENTIFIED'}
                  onChange={() => setMode('IDENTIFIED')}
                  className="mt-0.5 h-4 w-4 text-[#006B3C] focus:ring-[#006B3C] accent-[#006B3C] shrink-0"
                />
                <span className="space-y-0.5 text-sm">
                  <span className="block font-semibold text-gray-900">Identified</span>
                  <span className="block text-xs text-gray-700 leading-relaxed">
                    {IDENTIFIED_MODE_NOTICE}
                  </span>
                </span>
              </label>

              <label
                htmlFor="edit-survey-mode-anonymous"
                className={`flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
                  mode === 'ANONYMOUS'
                    ? 'border-indigo-700 bg-indigo-50/70'
                    : 'border-gray-300 bg-white hover:bg-gray-50'
                }`}
              >
                <input
                  id="edit-survey-mode-anonymous"
                  name="mode"
                  type="radio"
                  value="ANONYMOUS"
                  checked={mode === 'ANONYMOUS'}
                  onChange={() => setMode('ANONYMOUS')}
                  className="mt-0.5 h-4 w-4 text-indigo-700 focus:ring-indigo-700 accent-indigo-700 shrink-0"
                />
                <span className="space-y-0.5 text-sm">
                  <span className="block font-semibold text-gray-900">Anonymous</span>
                  <span className="block text-xs text-gray-700 leading-relaxed">
                    {ANONYMOUS_MODE_NOTICE}
                  </span>
                </span>
              </label>
            </div>
          </fieldset>
        )}

        <div className="space-y-1.5">
          <label htmlFor="edit-survey-title" className="block text-sm font-medium text-gray-900">
            Title {!isDraft && <span aria-hidden="true" className="text-red-600">*</span>}
          </label>
          <p id="edit-survey-title-hint" className="text-xs text-gray-500">
            {isDraft
              ? 'Optional for drafts (0–120 characters).'
              : 'Required after publication (1–120 characters).'}
          </p>
          <input
            id="edit-survey-title"
            name="title"
            type="text"
            required={!isDraft}
            data-field-key="title"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              clearFieldError('title');
            }}
            aria-invalid={Boolean(fieldErrors.title)}
            aria-describedby={
              fieldErrors.title
                ? 'edit-survey-title-hint edit-survey-title-error'
                : 'edit-survey-title-hint'
            }
            className="block w-full rounded-md border border-gray-400 px-3 py-2.5 text-base text-gray-900 focus:border-[#006B3C] focus:outline-none focus:ring-2 focus:ring-[#006B3C]"
          />
          <div className="flex justify-between text-xs">
            <span
              id="edit-survey-title-error"
              role={fieldErrors.title ? 'alert' : undefined}
              className="text-red-700 font-medium"
            >
              {fieldErrors.title ?? ''}
            </span>
            <span className="text-gray-500 tabular-nums">
              {title.trim().length}/{MAX_TITLE_LENGTH}
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="edit-survey-description"
            className="block text-sm font-medium text-gray-900"
          >
            Description
          </label>
          <textarea
            id="edit-survey-description"
            name="description"
            rows={3}
            data-field-key="description"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              clearFieldError('description');
            }}
            aria-invalid={Boolean(fieldErrors.description)}
            aria-describedby={fieldErrors.description ? 'edit-survey-description-error' : undefined}
            className="block w-full rounded-md border border-gray-400 px-3 py-2.5 text-base text-gray-900 focus:border-[#006B3C] focus:outline-none focus:ring-2 focus:ring-[#006B3C]"
          />
          <div className="flex justify-between text-xs">
            <span
              id="edit-survey-description-error"
              role={fieldErrors.description ? 'alert' : undefined}
              className="text-red-700 font-medium"
            >
              {fieldErrors.description ?? ''}
            </span>
            <span className="text-gray-500 tabular-nums">
              {description.length}/{MAX_DESCRIPTION_LENGTH}
            </span>
          </div>
        </div>

        {isClosed ? (
          <div className="space-y-1 rounded-md bg-gray-50 border border-gray-200 p-3 text-sm">
            <div className="font-medium text-gray-700">Scheduled close (Asia/Bangkok)</div>
            <div className="text-gray-900 tabular-nums">
              {survey.closeAt ? formatBangkokDateTime(survey.closeAt) : 'No scheduled close'}
            </div>
            <p className="text-xs text-gray-600">Closed surveys cannot be reopened.</p>
          </div>
        ) : (
          <div className="space-y-1.5">
            <label
              htmlFor="edit-survey-close-at"
              className="block text-sm font-medium text-gray-900"
            >
              Scheduled close date and time (optional, Asia/Bangkok)
            </label>
            <p id="edit-survey-close-at-hint" className="text-xs text-gray-500">
              Leave blank for no automatic close date. If set, must be in the future (UTC+7).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="edit-survey-close-at"
                name="closeAt"
                type="datetime-local"
                data-field-key="closeAt"
                value={closeAtInput}
                onChange={(e) => {
                  setCloseAtInput(e.target.value);
                  clearFieldError('closeAt');
                }}
                aria-invalid={Boolean(fieldErrors.closeAt)}
                aria-describedby={
                  fieldErrors.closeAt
                    ? 'edit-survey-close-at-hint edit-survey-close-at-error'
                    : 'edit-survey-close-at-hint'
                }
                className="block w-full sm:max-w-xs rounded-md border border-gray-400 px-3 py-2.5 text-base text-gray-900 focus:border-[#006B3C] focus:outline-none focus:ring-2 focus:ring-[#006B3C]"
              />
              {closeAtInput && (
                <button
                  type="button"
                  onClick={() => {
                    setCloseAtInput('');
                    clearFieldError('closeAt');
                  }}
                  className="px-3 py-2.5 min-h-[44px] rounded-md border border-gray-300 bg-white text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Clear close date
                </button>
              )}
            </div>
            {fieldErrors.closeAt && (
              <p
                id="edit-survey-close-at-error"
                role="alert"
                className="text-xs text-red-700 font-medium"
              >
                {fieldErrors.closeAt}
              </p>
            )}
          </div>
        )}

        {isDraft ? (
          <div className="space-y-1.5">
            <label
              htmlFor="edit-survey-max-responses"
              className="block text-sm font-medium text-gray-900"
            >
              Response limit (optional, 1–1000)
            </label>
            <input
              id="edit-survey-max-responses"
              name="maxResponses"
              type="number"
              inputMode="numeric"
              min={MIN_MAX_RESPONSES}
              max={MAX_MAX_RESPONSES}
              step={1}
              placeholder="Unlimited"
              data-field-key="maxResponses"
              value={maxResponsesInput}
              onChange={(e) => {
                setMaxResponsesInput(e.target.value);
                setMaxResponsesBadInput(e.target.validity.badInput);
                clearFieldError('maxResponses');
              }}
              aria-invalid={Boolean(fieldErrors.maxResponses)}
              aria-describedby={
                fieldErrors.maxResponses ? 'edit-survey-max-responses-error' : undefined
              }
              className="block w-full sm:max-w-xs rounded-md border border-gray-400 px-3 py-2.5 text-base text-gray-900 focus:border-[#006B3C] focus:outline-none focus:ring-2 focus:ring-[#006B3C]"
            />
            {fieldErrors.maxResponses && (
              <p
                id="edit-survey-max-responses-error"
                role="alert"
                className="text-xs text-red-700 font-medium"
              >
                {fieldErrors.maxResponses}
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-md bg-gray-50 border border-gray-200 p-3 text-sm">
            <div>
              <span className="text-xs font-medium text-gray-500">Response mode</span>
              <p className="mt-0.5 text-gray-900">
                {survey.mode === 'IDENTIFIED' ? IDENTIFIED_MODE_NOTICE : ANONYMOUS_MODE_NOTICE}
              </p>
            </div>
            <div>
              <span className="text-xs font-medium text-gray-500">Response limit</span>
              <p className="mt-0.5 text-gray-900 tabular-nums">
                {survey.maxResponses !== null ? `${survey.maxResponses} responses` : 'Unlimited'}
              </p>
            </div>
          </div>
        )}

        <section aria-labelledby="edit-questions-heading" className="space-y-4 pt-2 border-t border-gray-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="edit-questions-heading" className="text-lg font-semibold text-gray-900">
                Questions ({isDraft ? questions.length : survey.questions.length}/{MAX_QUESTIONS})
              </h2>
            </div>
            {isDraft && (
              <button
                type="button"
                onClick={addQuestion}
                disabled={questions.length >= MAX_QUESTIONS}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-md border border-[#006B3C] text-[#006B3C] hover:bg-[#EAF6EF] text-sm font-medium disabled:opacity-50 transition-colors"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Add question
              </button>
            )}
          </div>

          {!isDraft ? (
            <ol className="space-y-3">
              {survey.questions.map((q) => (
                <li
                  key={q.id}
                  className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="text-sm font-medium text-gray-900 break-words">
                      {q.position}. {q.text}
                    </span>
                    <span className="text-xs px-2 py-0.5 rounded bg-white border border-gray-200 text-gray-600">
                      {QUESTION_TYPE_LABELS[q.type]}
                    </span>
                  </div>
                  {isChoiceQuestionType(q.type) && q.options.length > 0 && (
                    <ol className="list-decimal list-inside text-xs text-gray-700 space-y-1">
                      {q.options.map((opt) => (
                        <li key={opt.id}>{opt.text}</li>
                      ))}
                    </ol>
                  )}
                </li>
              ))}
            </ol>
          ) : questions.length === 0 ? (
            <div className="rounded-md border border-dashed border-gray-300 bg-gray-50 p-6 text-center text-sm text-gray-600">
              No questions yet. Click &ldquo;Add question&rdquo; to add questions.
            </div>
          ) : (
            <ol className="space-y-4">
              {questions.map((question, qIndex) => {
                const typeId = `edit-q-${question.localId}-type`;
                const textId = `edit-q-${question.localId}-text`;
                const reqId = `edit-q-${question.localId}-required`;
                const textErrorKey = `questions.${qIndex}.text`;
                const optionsErrorKey = `questions.${qIndex}.options`;
                const textError = fieldErrors[textErrorKey];
                const optionsError = fieldErrors[optionsErrorKey];

                return (
                  <li
                    key={question.localId}
                    className="rounded-lg border border-gray-200 bg-gray-50/60 p-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-gray-900">
                        Question {qIndex + 1}
                      </h3>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => moveQuestion(qIndex, -1)}
                          disabled={qIndex === 0}
                          aria-label={`Move question ${qIndex + 1} up`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded border border-gray-300 bg-white text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-40"
                        >
                          <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                          Up
                        </button>
                        <button
                          type="button"
                          onClick={() => moveQuestion(qIndex, 1)}
                          disabled={qIndex === questions.length - 1}
                          aria-label={`Move question ${qIndex + 1} down`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded border border-gray-300 bg-white text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-40"
                        >
                          <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                          Down
                        </button>
                        <button
                          type="button"
                          onClick={() => removeQuestion(qIndex)}
                          aria-label={`Remove question ${qIndex + 1}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Remove
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="space-y-1">
                        <label htmlFor={typeId} className="block text-sm font-medium text-gray-800">
                          Question type
                        </label>
                        <select
                          id={typeId}
                          data-field-key={`questions-${qIndex}-type`}
                          value={question.type}
                          onChange={(e) => {
                            updateQuestion(qIndex, {
                              type: e.target.value as QuestionType,
                            });
                            clearFieldError(`questions.${qIndex}.type`);
                            clearFieldError(optionsErrorKey);
                          }}
                          className="block w-full rounded-md border border-gray-400 bg-white px-3 py-2.5 text-base text-gray-900 focus:border-[#006B3C] focus:outline-none focus:ring-2 focus:ring-[#006B3C]"
                        >
                          <option value="SINGLE_CHOICE">Single choice</option>
                          <option value="MULTIPLE_CHOICE">Multiple choice (select many)</option>
                          <option value="RATING">Rating 1–5</option>
                          <option value="FREE_TEXT">Free text</option>
                        </select>
                      </div>

                      <div className="sm:col-span-2 space-y-1">
                        <label htmlFor={textId} className="block text-sm font-medium text-gray-800">
                          Question text <span aria-hidden="true" className="text-red-600">*</span>
                        </label>
                        <input
                          id={textId}
                          type="text"
                          required
                          data-field-key={`questions-${qIndex}-text`}
                          value={question.text}
                          onChange={(e) => {
                            updateQuestion(qIndex, { text: e.target.value });
                            clearFieldError(textErrorKey);
                          }}
                          aria-invalid={Boolean(textError)}
                          aria-describedby={textError ? `${textId}-error` : undefined}
                          className="block w-full rounded-md border border-gray-400 bg-white px-3 py-2.5 text-base text-gray-900 focus:border-[#006B3C] focus:outline-none focus:ring-2 focus:ring-[#006B3C]"
                        />
                        {textError && (
                          <p id={`${textId}-error`} role="alert" className="text-xs font-medium text-red-700">
                            {textError}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        id={reqId}
                        type="checkbox"
                        checked={question.required}
                        onChange={(e) => updateQuestion(qIndex, { required: e.target.checked })}
                        className="h-4 w-4 rounded border-gray-400 text-[#006B3C] focus:ring-[#006B3C] accent-[#006B3C]"
                      />
                      <label htmlFor={reqId} className="text-sm font-medium text-gray-800">
                        Required
                      </label>
                    </div>

                    {isChoiceQuestionType(question.type) ? (
                      <div className="space-y-3 pt-2 border-t border-gray-200">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium text-gray-800">
                            Options ({question.options.length}/{MAX_OPTIONS_PER_QUESTION})
                          </span>
                          <button
                            type="button"
                            onClick={() => addOption(qIndex)}
                            disabled={question.options.length >= MAX_OPTIONS_PER_QUESTION}
                            className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded border border-gray-300 bg-white text-xs font-medium text-gray-800 hover:bg-gray-100 disabled:opacity-50"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            Add option
                          </button>
                        </div>

                        {optionsError && (
                          <p role="alert" className="text-xs font-medium text-red-700">
                            {optionsError}
                          </p>
                        )}

                        {question.options.length > 0 && (
                          <ul className="space-y-2.5">
                            {question.options.map((opt, oIndex) => {
                              const optId = `edit-q-${question.localId}-opt-${opt.localId}`;
                              const optErrorKey = `questions.${qIndex}.options.${oIndex}.text`;
                              const optError = fieldErrors[optErrorKey];
                              return (
                                <li key={opt.localId} className="space-y-1">
                                  <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                                    <div className="flex-1 space-y-1">
                                      <label
                                        htmlFor={optId}
                                        className="block text-xs font-medium text-gray-700"
                                      >
                                        Option {oIndex + 1}{' '}
                                        <span aria-hidden="true" className="text-red-600">*</span>
                                      </label>
                                      <input
                                        id={optId}
                                        type="text"
                                        required
                                        data-field-key={`questions-${qIndex}-options-${oIndex}-text`}
                                        value={opt.text}
                                        onChange={(e) =>
                                          updateOptionText(qIndex, oIndex, e.target.value)
                                        }
                                        aria-invalid={Boolean(optError)}
                                        aria-describedby={optError ? `${optId}-error` : undefined}
                                        className="block w-full rounded-md border border-gray-400 bg-white px-3 py-2 text-base text-gray-900 focus:border-[#006B3C] focus:outline-none focus:ring-2 focus:ring-[#006B3C]"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => removeOption(qIndex, oIndex)}
                                      aria-label={`Remove option ${oIndex + 1} from question ${qIndex + 1}`}
                                      className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[42px] rounded border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 shrink-0"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                      Remove
                                    </button>
                                  </div>
                                  {optError && (
                                    <p
                                      id={`${optId}-error`}
                                      role="alert"
                                      className="text-xs font-medium text-red-700"
                                    >
                                      {optError}
                                    </p>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    ) : question.type === 'FREE_TEXT' ? (
                      <p className="text-xs text-gray-600 pt-1">
                        Respondents can enter up to 1,000 characters.
                      </p>
                    ) : (
                      <p className="text-xs text-gray-600 pt-1">
                        Rating scale is fixed at 1–5.
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-3 pt-4 border-t border-gray-200">
          <Link
            to={`/my-surveys/${survey.id}`}
            className="inline-flex items-center justify-center px-4 py-2.5 min-h-[44px] rounded-md border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-md bg-[#006B3C] hover:bg-[#0B7A46] text-white text-sm font-medium shadow-sm disabled:opacity-60 transition-colors"
          >
            {isSubmitting ? (
              <>
                <Spinner size="sm" label="Saving changes..." />
                Saving...
              </>
            ) : (
              'Save changes'
            )}
          </button>
        </div>
      </form>
    </div>
  );
};

export default EditSurveyPage;
