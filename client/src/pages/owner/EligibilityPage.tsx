import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Users } from 'lucide-react';
import { apiFetch, ApiClientError } from '../../lib/apiClient';
import { EmptyState } from '../../components/EmptyState';
import { ErrorBanner } from '../../components/ErrorBanner';
import { Spinner } from '../../components/Spinner';
import {
  displaySurveyTitle,
  STATUS_BADGE_STYLES,
  type RespondentOption,
  type SurveyDetail,
} from './ownerUtils';

export const EligibilityPage: React.FC = () => {
  const { surveyId } = useParams<{ surveyId: string }>();
  const navigate = useNavigate();

  const [survey, setSurvey] = useState<SurveyDetail | null>(null);
  const [respondents, setRespondents] = useState<RespondentOption[]>([]);
  const [eligibility, setEligibility] = useState<'ALL' | 'SELECTED'>('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ApiClientError | null>(null);
  const [genericLoadError, setGenericLoadError] = useState<string | null>(null);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<ApiClientError | null>(null);
  const [genericError, setGenericError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!surveyId) return;
    let active = true;
    setLoading(true);
    setLoadError(null);
    setGenericLoadError(null);

    Promise.all([
      apiFetch<SurveyDetail>(`/surveys/${surveyId}`),
      apiFetch<RespondentOption[]>('/respondents'),
    ])
      .then(([surveyRes, respRes]) => {
        if (!active) return;
        const s = surveyRes.data;
        setSurvey(s);
        setRespondents(Array.isArray(respRes.data) ? respRes.data : []);
        setEligibility(s.eligibility);
        setSelectedIds(new Set(s.eligibleRespondentIds ?? []));
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiClientError) {
          setLoadError(err);
        } else {
          setGenericLoadError('Unable to load survey eligibility.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [surveyId]);

  const toggleRespondent = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    setValidationError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!survey || survey.status === 'CLOSED' || isSubmitting) return;

    setApiError(null);
    setGenericError(null);
    setValidationError(null);

    if (eligibility === 'SELECTED' && selectedIds.size === 0) {
      setValidationError('Select at least one active respondent.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload =
        eligibility === 'ALL'
          ? { eligibility: 'ALL' as const }
          : { eligibility: 'SELECTED' as const, respondentIds: Array.from(selectedIds) };

      await apiFetch(`/surveys/${survey.id}/eligibility`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });

      navigate(`/my-surveys/${survey.id}`, {
        state: { flashMessage: 'Eligibility updated.' },
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setApiError(err);
      } else {
        setGenericError('Could not update eligibility. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <Spinner size="lg" label="Loading eligibility settings..." />
        <p className="mt-3 text-sm text-gray-600">Loading eligibility settings...</p>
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
          message="You are not allowed to manage eligibility for this survey."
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
          <ErrorBanner message={genericLoadError ?? 'Unable to load eligibility settings.'} />
        )}
        <Link to="/my-surveys" className="text-sm font-medium text-[#006B3C] hover:underline">
          &larr; Back to My Surveys
        </Link>
      </div>
    );
  }

  const isClosed = survey.status === 'CLOSED';
  const badge = STATUS_BADGE_STYLES[survey.status];

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <Link
          to={`/my-surveys/${survey.id}`}
          className="text-sm font-medium text-[#006B3C] hover:underline"
        >
          &larr; Back to Survey Details
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold text-gray-900">Manage Eligibility</h1>
          <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${badge.className}`}
          >
            {badge.label}
          </span>
        </div>
        <p className="mt-1 text-sm text-gray-600 break-words">
          Survey: <span className="font-medium text-gray-900">{displaySurveyTitle(survey.title)}</span>
        </p>
      </div>

      {isClosed && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Closed surveys cannot have their eligibility changed.</p>
            <p className="text-xs text-amber-800 mt-0.5">
              Existing responses remain preserved and available in the summary.
            </p>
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
        onSubmit={handleSubmit}
        noValidate
        className="space-y-6 bg-white rounded-lg border border-gray-200 p-4 sm:p-6 shadow-sm"
      >
        <fieldset className="space-y-3" disabled={isClosed}>
          <legend className="text-sm font-semibold text-gray-900">Who can answer this survey?</legend>

          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-3 rounded-md border border-gray-200 p-3 hover:bg-gray-50">
              <input
                id="elig-all"
                name="eligibility"
                type="radio"
                value="ALL"
                checked={eligibility === 'ALL'}
                onChange={() => {
                  setEligibility('ALL');
                  setValidationError(null);
                }}
                className="h-4 w-4 text-[#006B3C] focus:ring-[#006B3C] accent-[#006B3C]"
              />
              <label htmlFor="elig-all" className="text-sm font-medium text-gray-900 cursor-pointer flex-1">
                All active respondents
              </label>
            </div>

            <div className="flex items-center gap-3 rounded-md border border-gray-200 p-3 hover:bg-gray-50">
              <input
                id="elig-selected"
                name="eligibility"
                type="radio"
                value="SELECTED"
                checked={eligibility === 'SELECTED'}
                onChange={() => {
                  setEligibility('SELECTED');
                  setValidationError(null);
                }}
                className="h-4 w-4 text-[#006B3C] focus:ring-[#006B3C] accent-[#006B3C]"
              />
              <label htmlFor="elig-selected" className="text-sm font-medium text-gray-900 cursor-pointer flex-1">
                Selected respondents
              </label>
            </div>
          </div>
        </fieldset>

        {eligibility === 'SELECTED' && (
          <fieldset className="space-y-3 pt-2 border-t border-gray-200" disabled={isClosed}>
            <legend className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
              <Users className="w-4 h-4 text-[#006B3C]" aria-hidden="true" />
              Select eligible respondents ({selectedIds.size} selected)
            </legend>
            <p className="text-xs text-gray-500">
              Changing eligibility affects future visibility and submissions only; existing responses are kept.
            </p>

            {validationError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {validationError}
              </p>
            )}

            {respondents.length === 0 ? (
              <p className="text-sm text-gray-600 bg-gray-50 rounded-md p-4 border border-gray-200">
                No active respondent accounts found.
              </p>
            ) : (
              <ul className="divide-y divide-gray-200 rounded-md border border-gray-200">
                {respondents.map((resp) => {
                  const checkboxId = `resp-checkbox-${resp.id}`;
                  return (
                    <li key={resp.id} className="flex items-center gap-3 px-3 py-2.5 hover:bg-gray-50">
                      <input
                        id={checkboxId}
                        name="respondentIds"
                        type="checkbox"
                        value={resp.id}
                        checked={selectedIds.has(resp.id)}
                        onChange={() => toggleRespondent(resp.id)}
                        className="h-4 w-4 rounded border-gray-400 text-[#006B3C] focus:ring-[#006B3C] accent-[#006B3C]"
                      />
                      <label
                        htmlFor={checkboxId}
                        className="flex-1 text-sm text-gray-900 cursor-pointer break-words"
                      >
                        <span className="font-medium">{resp.displayName}</span>{' '}
                        <span className="text-gray-500">({resp.email})</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </fieldset>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-3 pt-4 border-t border-gray-200">
          <Link
            to={`/my-surveys/${survey.id}`}
            className="inline-flex items-center justify-center px-4 py-2.5 min-h-[44px] rounded-md border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isClosed || isSubmitting}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-md bg-[#006B3C] hover:bg-[#0B7A46] text-white text-sm font-medium shadow-sm disabled:opacity-60 transition-colors"
          >
            {isSubmitting ? (
              <>
                <Spinner size="sm" label="Saving eligibility..." />
                Saving...
              </>
            ) : (
              'Save eligibility'
            )}
          </button>
        </div>
      </form>
    </div>
  );
};

export default EligibilityPage;
