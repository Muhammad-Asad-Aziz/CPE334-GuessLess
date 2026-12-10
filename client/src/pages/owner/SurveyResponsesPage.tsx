import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';
import { apiFetch, ApiClientError } from '../../lib/apiClient';
import { Spinner } from '../../components/Spinner';
import { EmptyState } from '../../components/EmptyState';
import { ErrorBanner } from '../../components/ErrorBanner';
import {
  formatBangkokDateTime,
  type IndividualResponseListItem,
} from './ownerUtils';

const PAGE_SIZE = 20;

export const SurveyResponsesPage: React.FC = () => {
  const { surveyId } = useParams<{ surveyId: string }>();
  const [responses, setResponses] = useState<IndividualResponseListItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [genericError, setGenericError] = useState<string | null>(null);
  const [isAnonymousNotAvailable, setIsAnonymousNotAvailable] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [surveyId]);

  useEffect(() => {
    if (!surveyId) return;
    let active = true;
    const loadResponses = async () => {
      setLoading(true);
      setError(null);
      setGenericError(null);
      setIsAnonymousNotAvailable(false);
      try {
        const res = await apiFetch<IndividualResponseListItem[]>(
          `/surveys/${surveyId}/responses?page=${page}&pageSize=${PAGE_SIZE}`
        );
        if (!active) return;
        setResponses(res.data);
        setTotal(res.meta?.total ?? res.data.length);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiClientError) {
          if (
            err.status === 404 &&
            err.message.toLowerCase().includes('anonymous')
          ) {
            setIsAnonymousNotAvailable(true);
          }
          setError(err);
        } else {
          setGenericError('Unable to load individual responses.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadResponses();
    return () => {
      active = false;
    };
  }, [surveyId, page]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <Spinner size="lg" label="Loading individual responses..." />
        <p className="mt-3 text-sm text-gray-600">Loading individual responses...</p>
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

  if (error?.status === 403) {
    return (
      <div className="max-w-xl mx-auto py-12">
        <ErrorBanner
          message="You are not allowed to view these responses."
          requestId={error.requestId}
        />
      </div>
    );
  }

  if (error || genericError) {
    return (
      <div className="max-w-xl mx-auto py-12 space-y-4">
        {error ? (
          <ErrorBanner
            message={error.message}
            details={error.details}
            requestId={error.requestId}
          />
        ) : (
          <ErrorBanner message={genericError ?? 'Unable to load individual responses.'} />
        )}
        <Link
          to={`/my-surveys/${surveyId ?? ''}/summary`}
          className="text-sm font-medium text-[#006B3C] hover:underline"
        >
          &larr; Back to summary
        </Link>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={`/my-surveys/${surveyId ?? ''}/summary`}
          className="text-sm font-medium text-[#006B3C] hover:underline"
        >
          &larr; Back to summary
        </Link>
      </div>

      <header className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6 shadow-sm space-y-1">
        <h1 className="text-2xl font-bold text-gray-900">Individual Responses</h1>
        <p className="text-sm text-gray-600">
          Total submissions: <span className="font-semibold tabular-nums">{total}</span>
        </p>
      </header>

      {responses.length === 0 ? (
        <EmptyState
          title="No responses yet."
          description="Individual submissions will appear here once respondents complete this survey."
        />
      ) : (
        <>
          <div className="hidden md:block bg-white rounded-lg border border-gray-200 shadow-sm overflow-hidden">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider"
                  >
                    Respondent
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider"
                  >
                    Submitted (Asia/Bangkok)
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-right text-xs font-semibold text-gray-600 uppercase tracking-wider"
                  >
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {responses.map((item) => (
                  <tr key={item.responseId} className="hover:bg-gray-50">
                    <td className="px-6 py-4 text-sm font-medium text-gray-900 break-words">
                      {item.respondentDisplayName}
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-600 tabular-nums whitespace-nowrap">
                      {formatBangkokDateTime(item.submittedAt)}
                    </td>
                    <td className="px-6 py-4 text-right text-sm font-medium whitespace-nowrap">
                      <Link
                        to={`/my-surveys/${surveyId ?? ''}/responses/${item.responseId}`}
                        className="text-[#006B3C] hover:underline font-medium"
                      >
                        View answers
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul role="list" className="space-y-3 md:hidden">
            {responses.map((item) => (
              <li
                key={item.responseId}
                className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm space-y-2.5"
              >
                <div className="space-y-1 min-w-0">
                  <p className="text-base font-semibold text-gray-900 break-words">
                    {item.respondentDisplayName}
                  </p>
                  <p className="text-xs text-gray-600 tabular-nums">
                    Submitted (Asia/Bangkok): {formatBangkokDateTime(item.submittedAt)}
                  </p>
                </div>
                <div>
                  <Link
                    to={`/my-surveys/${surveyId ?? ''}/responses/${item.responseId}`}
                    className="inline-flex items-center justify-center px-4 py-2 min-h-[44px] rounded-md border border-[#006B3C] text-[#006B3C] hover:bg-[#EAF6EF] text-sm font-medium transition-colors"
                  >
                    View answers
                  </Link>
                </div>
              </li>
            ))}
          </ul>

          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="inline-flex items-center gap-1 px-3 py-2 min-h-[44px] rounded-md border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                Previous
              </button>
              <span className="text-sm text-gray-600 tabular-nums">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="inline-flex items-center gap-1 px-3 py-2 min-h-[44px] rounded-md border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Next
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default SurveyResponsesPage;
