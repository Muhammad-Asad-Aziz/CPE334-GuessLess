import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle, Clock, ShieldCheck } from 'lucide-react';
import { apiFetch, ApiClientError } from '../../lib/apiClient';
import { Spinner } from '../../components/Spinner';
import { EmptyState } from '../../components/EmptyState';
import { ErrorBanner } from '../../components/ErrorBanner';
import {
  formatBangkokDateTime,
  type IndividualResponseDetail,
} from './ownerUtils';

export const ResponseDetailPage: React.FC = () => {
  const { surveyId, responseId } = useParams<{ surveyId: string; responseId: string }>();
  const [detail, setDetail] = useState<IndividualResponseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [genericError, setGenericError] = useState<string | null>(null);
  const [isAnonymousNotAvailable, setIsAnonymousNotAvailable] = useState(false);

  useEffect(() => {
    if (!surveyId || !responseId) return;
    let active = true;
    const loadDetail = async () => {
      setLoading(true);
      setError(null);
      setGenericError(null);
      setIsAnonymousNotAvailable(false);
      try {
        const res = await apiFetch<IndividualResponseDetail>(
          `/surveys/${surveyId}/responses/${responseId}`
        );
        if (!active) return;
        setDetail(res.data);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiClientError) {
          if (err.status === 404 && err.message.toLowerCase().includes('anonymous')) {
            setIsAnonymousNotAvailable(true);
          }
          setError(err);
        } else {
          setGenericError('Unable to load response details.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadDetail();
    return () => {
      active = false;
    };
  }, [surveyId, responseId]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <Spinner size="lg" label="Loading response details..." />
        <p className="mt-3 text-sm text-gray-600">Loading response details...</p>
      </div>
    );
  }

  if (isAnonymousNotAvailable) {
    return (
      <div className="max-w-xl mx-auto py-12 space-y-4">
        <div
          role="status"
          className="rounded-lg border border-indigo-200 bg-indigo-50 p-5 text-sm text-indigo-950 flex items-start gap-3 shadow-sm"
        >
          <ShieldCheck className="w-5 h-5 text-indigo-700 mt-0.5 shrink-0" aria-hidden="true" />
          <p className="font-medium leading-relaxed">
            Individual responses are not available for anonymous surveys.
          </p>
        </div>
        <div className="text-center">
          <Link
            to={`/my-surveys/${surveyId ?? ''}/summary`}
            className="text-sm font-medium text-[#006B3C] hover:underline"
          >
            &larr; Back to summary
          </Link>
        </div>
      </div>
    );
  }

  if (error?.status === 409) {
    return (
      <div className="max-w-xl mx-auto py-12 space-y-4">
        <EmptyState
          title="A draft has no results yet."
          description="Publish this survey to begin collecting responses."
        />
        <div className="text-center">
          <Link
            to={`/my-surveys/${surveyId ?? ''}`}
            className="text-sm font-medium text-[#006B3C] hover:underline"
          >
            &larr; Back to survey detail
          </Link>
        </div>
      </div>
    );
  }

  if (error?.status === 404) {
    return (
      <div className="max-w-xl mx-auto py-12 space-y-4">
        <EmptyState
          title="Response not found."
          description="This response does not exist or you do not have access to it."
        />
        <div className="text-center">
          <Link
            to={`/my-surveys/${surveyId ?? ''}/responses`}
            className="text-sm font-medium text-[#006B3C] hover:underline"
          >
            &larr; Back to responses
          </Link>
        </div>
      </div>
    );
  }

  if (error?.status === 403) {
    return (
      <div className="max-w-xl mx-auto py-12">
        <ErrorBanner
          message="You are not allowed to view this response."
          requestId={error.requestId}
        />
      </div>
    );
  }

  if (error || genericError || !detail) {
    return (
      <div className="max-w-xl mx-auto py-12 space-y-4">
        {error ? (
          <ErrorBanner
            message={error.message}
            details={error.details}
            requestId={error.requestId}
          />
        ) : (
          <ErrorBanner message={genericError ?? 'Unable to load response details.'} />
        )}
        <Link
          to={`/my-surveys/${surveyId ?? ''}/responses`}
          className="text-sm font-medium text-[#006B3C] hover:underline"
        >
          &larr; Back to responses
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <Link
          to={`/my-surveys/${detail.surveyId}/responses`}
          className="text-sm font-medium text-[#006B3C] hover:underline"
        >
          &larr; Back to responses
        </Link>
      </div>

      <header className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6 shadow-sm space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-gray-900 break-words">
            {detail.respondentDisplayName}
          </h1>
          <span className="inline-flex items-center gap-1.5 text-xs text-gray-600 font-mono">
            <Clock className="w-3.5 h-3.5 text-gray-400" aria-hidden="true" />
            {formatBangkokDateTime(detail.submittedAt)} (Asia/Bangkok)
          </span>
        </div>
        <p className="text-xs text-gray-500 break-all">
          Response ID: <span className="font-mono">{detail.responseId}</span>
        </p>
      </header>

      <section aria-labelledby="response-answers-heading" className="space-y-4">
        <h2
          id="response-answers-heading"
          className="text-sm font-semibold text-gray-700 uppercase tracking-wider"
        >
          Submitted Answers
        </h2>

        <ol className="space-y-4">
          {detail.answers.map((ans) => (
            <li
              key={ans.questionId}
              className="bg-white rounded-lg border border-gray-200 p-4 sm:p-5 shadow-sm space-y-2 min-w-0"
            >
              <div className="text-sm font-medium text-gray-900 break-words">
                {ans.position}. {ans.text}
              </div>

              <div className="pt-2 pl-3 border-l-2 border-[#006B3C] bg-emerald-50/30 py-2 pr-3 rounded-r">
                {ans.type === 'SINGLE_CHOICE' && (
                  <div className="flex items-center gap-2 text-sm text-gray-800">
                    <CheckCircle className="w-4 h-4 text-[#006B3C] shrink-0" aria-hidden="true" />
                    <span className="font-medium break-words">
                      {ans.selectedOptions.length > 0
                        ? ans.selectedOptions.map((o) => o.text).join(', ')
                        : 'No answer'}
                    </span>
                  </div>
                )}

                {ans.type === 'MULTIPLE_CHOICE' && (
                  ans.selectedOptions.length > 0 ? (
                    <ul className="space-y-1 text-sm text-gray-800">
                      {ans.selectedOptions.map((o) => (
                        <li key={o.id} className="flex items-center gap-2">
                          <CheckCircle
                            className="w-4 h-4 text-[#006B3C] shrink-0"
                            aria-hidden="true"
                          />
                          <span className="font-medium break-words">{o.text}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-sm text-gray-500 italic">No answer</span>
                  )
                )}

                {ans.type === 'RATING' && (
                  <div className="text-sm text-gray-800">
                    {ans.rating !== null ? (
                      <span className="font-medium">
                        Rating:{' '}
                        <span className="font-bold text-[#006B3C] text-base">{ans.rating}</span> / 5
                      </span>
                    ) : (
                      <span className="text-sm text-gray-500 italic">No answer</span>
                    )}
                  </div>
                )}

                {ans.type === 'FREE_TEXT' && (
                  ans.textValue !== null && ans.textValue.trim().length > 0 ? (
                    <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">
                      {ans.textValue}
                    </p>
                  ) : (
                    <span className="text-sm text-gray-500 italic">No answer</span>
                  )
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
};

export default ResponseDetailPage;
