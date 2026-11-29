import React, { useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, ShieldCheck, UserCheck, UserX } from 'lucide-react';
import { apiFetch, ApiClientError } from '../../lib/apiClient';
import { Spinner } from '../../components/Spinner';
import { ErrorBanner } from '../../components/ErrorBanner';
import { EmptyState } from '../../components/EmptyState';
import type { UserInfo } from '../../components/Navbar';
import './adminDialog.css';

type UserRole = 'RESPONDENT' | 'SURVEY_OWNER' | 'ADMIN';

interface AdminUserItem {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

interface AdminUsersPageProps {
  currentUser?: UserInfo | null;
}

const ROLE_BADGE_STYLES: Record<UserRole, { label: string; className: string }> = {
  SURVEY_OWNER: {
    label: 'Survey Owner',
    className: 'bg-blue-50 text-blue-800 border border-blue-200',
  },
  RESPONDENT: {
    label: 'Respondent',
    className: 'bg-amber-50 text-amber-800 border border-amber-200',
  },
  ADMIN: {
    label: 'Administrator',
    className: 'bg-purple-50 text-purple-800 border border-purple-200',
  },
};

const BANGKOK_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatBangkokDateTime(isoString: string | null | undefined): string {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  const parts = BANGKOK_FORMATTER.formatToParts(date);
  const lookup = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${lookup.year}-${lookup.month}-${lookup.day} ${lookup.hour}:${lookup.minute}`;
}

export const AdminUsersPage: React.FC<AdminUsersPageProps> = ({ currentUser }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogTitleId = useId();

  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>({ page: 1, pageSize: 20, total: 0 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ApiClientError | null>(null);
  const [genericLoadError, setGenericLoadError] = useState<string | null>(null);

  const [actionError, setActionError] = useState<ApiClientError | null>(null);
  const [genericActionError, setGenericActionError] = useState<string | null>(null);
  const [flashMessage, setFlashMessage] = useState<string | null>(null);

  const [pendingTarget, setPendingTarget] = useState<AdminUserItem | null>(null);
  const [isMutating, setIsMutating] = useState(false);

  useEffect(() => {
    let active = true;
    const loadUsers = async () => {
      setLoading(true);
      setLoadError(null);
      setGenericLoadError(null);
      try {
        const res = await apiFetch<AdminUserItem[]>(`/users?page=${page}&pageSize=20`);
        if (!active) return;
        setUsers(Array.isArray(res.data) ? res.data : []);
        if (res.meta) {
          setMeta(res.meta);
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiClientError) {
          setLoadError(err);
        } else {
          setGenericLoadError('Unable to load user accounts. Please try again.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    loadUsers();
    return () => {
      active = false;
    };
  }, [page]);

  const openConfirmDialog = (target: AdminUserItem) => {
    setActionError(null);
    setGenericActionError(null);
    setFlashMessage(null);
    setPendingTarget(target);
    dialogRef.current?.showModal();
  };

  const cancelConfirmDialog = () => {
    if (isMutating) return;
    dialogRef.current?.close('cancel');
  };

  const handleDialogClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    if (!isMutating) {
      setPendingTarget(null);
    }
  };

  const handleConfirmToggle = async () => {
    if (!pendingTarget || isMutating) return;
    const target = pendingTarget;
    const nextActive = !target.isActive;

    setIsMutating(true);
    setActionError(null);
    setGenericActionError(null);
    setFlashMessage(null);

    try {
      const res = await apiFetch<AdminUserItem>(`/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      });

      setUsers((prev) => prev.map((u) => (u.id === res.data.id ? res.data : u)));
      setPendingTarget(null);
      dialogRef.current?.close('confirmed');
      setFlashMessage(
        nextActive
          ? `Account enabled for ${res.data.displayName} (${res.data.email}).`
          : `Account disabled for ${res.data.displayName} (${res.data.email}). Active sessions have been revoked.`
      );
    } catch (err) {
      setPendingTarget(null);
      dialogRef.current?.close('error');
      if (err instanceof ApiClientError) {
        setActionError(err);
      } else {
        setGenericActionError('Could not update account status. Please try again.');
      }
    } finally {
      setIsMutating(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(meta.total / (meta.pageSize || 20)));

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <Spinner size="lg" label="Loading user accounts..." />
        <p className="mt-3 text-sm text-gray-600">Loading user accounts...</p>
      </div>
    );
  }

  if (loadError?.status === 403) {
    return (
      <div className="max-w-xl mx-auto py-12">
        <ErrorBanner
          message="You are not allowed to manage user accounts."
          requestId={loadError.requestId}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-[#006B3C] shrink-0" aria-hidden="true" />
            <h1 className="text-2xl font-bold text-gray-900">User Accounts</h1>
          </div>
          <p className="mt-1 text-sm text-gray-600">
            Enable or disable user accounts. Disabling an account immediately revokes active sessions and blocks sign-in. Dates shown in Asia/Bangkok (UTC+7).
          </p>
        </div>
      </div>

      {flashMessage && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-md bg-[#EAF6EF] border border-[#B7DFC7] px-4 py-3 text-sm font-medium text-[#006B3C]"
        >
          <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>{flashMessage}</span>
        </div>
      )}

      {loadError && (
        <ErrorBanner
          message={loadError.message}
          details={loadError.details}
          requestId={loadError.requestId}
        />
      )}
      {genericLoadError && <ErrorBanner message={genericLoadError} />}

      {actionError && (
        <ErrorBanner
          message={actionError.message}
          details={actionError.details}
          requestId={actionError.requestId}
          onDismiss={() => setActionError(null)}
        />
      )}
      {genericActionError && (
        <ErrorBanner
          message={genericActionError}
          onDismiss={() => setGenericActionError(null)}
        />
      )}

      {!loadError && !genericLoadError && users.length === 0 ? (
        <EmptyState
          title="No user accounts found."
          description="Seeded user accounts will appear here."
        />
      ) : null}

      {users.length > 0 && (
        <>
          {/* Desktop / Tablet table (768px and above) */}
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="admin-users-table-caption"
            className="hidden md:block bg-white rounded-lg border border-gray-200 shadow-sm overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#006B3C]"
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption id="admin-users-table-caption" className="sr-only">
                User accounts list with role, active status, creation timestamp in Asia/Bangkok time, and enable or disable action
              </caption>
              <thead className="bg-gray-50 border-b border-gray-200 text-xs font-semibold uppercase tracking-wide text-gray-600">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Email
                  </th>
                  <th scope="col" className="px-3 py-3 whitespace-nowrap">
                    Role
                  </th>
                  <th scope="col" className="px-3 py-3 whitespace-nowrap">
                    Status
                  </th>
                  <th scope="col" className="px-3 py-3 whitespace-nowrap">
                    Created
                  </th>
                  <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {users.map((account) => {
                  const roleBadge = ROLE_BADGE_STYLES[account.role];
                  const isSelf = Boolean(currentUser && account.id === currentUser.id);

                  return (
                    <tr key={account.id} className="hover:bg-gray-50">
                      <th scope="row" className="px-4 py-3 font-medium text-gray-900">
                        {account.displayName}
                      </th>
                      <td className="px-4 py-3 text-gray-700 break-all">{account.email}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${roleBadge.className}`}
                        >
                          {roleBadge.label}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            account.isActive
                              ? 'bg-[#EAF6EF] text-[#006B3C] border border-[#B7DFC7]'
                              : 'bg-red-50 text-red-700 border border-red-200'
                          }`}
                        >
                          {account.isActive ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-600 whitespace-nowrap tabular-nums">
                        {formatBangkokDateTime(account.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {isSelf ? (
                          <div className="inline-flex items-center justify-end gap-2">
                            <span className="text-xs font-medium text-gray-500">
                              Current account
                            </span>
                            <button
                              type="button"
                              disabled
                              aria-disabled="true"
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-md border border-gray-200 bg-gray-100 text-gray-400 text-xs font-medium cursor-not-allowed"
                            >
                              Disable
                            </button>
                          </div>
                        ) : account.isActive ? (
                          <button
                            type="button"
                            onClick={() => openConfirmDialog(account)}
                            disabled={!currentUser || isMutating}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-md border border-red-300 bg-white text-red-700 hover:bg-red-50 text-xs font-medium disabled:opacity-50 transition-colors"
                          >
                            <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                            Disable
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openConfirmDialog(account)}
                            disabled={!currentUser || isMutating}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-md bg-[#006B3C] hover:bg-[#0B7A46] text-white text-xs font-medium disabled:opacity-50 transition-colors"
                          >
                            <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Enable
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile stacked cards (below 768px, e.g. 360px) */}
          <ul role="list" className="space-y-3 md:hidden">
            {users.map((account) => {
              const roleBadge = ROLE_BADGE_STYLES[account.role];
              const isSelf = Boolean(currentUser && account.id === currentUser.id);

              return (
                <li
                  key={account.id}
                  className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-gray-900 break-words">
                        {account.displayName}
                      </h2>
                      <p className="text-xs text-gray-600 break-all mt-0.5">{account.email}</p>
                    </div>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium shrink-0 ${
                        account.isActive
                          ? 'bg-[#EAF6EF] text-[#006B3C] border border-[#B7DFC7]'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      {account.isActive ? 'Active' : 'Disabled'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${roleBadge.className}`}
                    >
                      {roleBadge.label}
                    </span>
                    <span className="tabular-nums">
                      Created: {formatBangkokDateTime(account.createdAt)}
                    </span>
                  </div>

                  <div className="pt-2 border-t border-gray-100 flex items-center justify-between gap-3">
                    {isSelf ? (
                      <>
                        <span className="text-xs font-medium text-gray-500">Current account</span>
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-md border border-gray-200 bg-gray-100 text-gray-400 text-sm font-medium cursor-not-allowed"
                        >
                          Disable
                        </button>
                      </>
                    ) : account.isActive ? (
                      <button
                        type="button"
                        onClick={() => openConfirmDialog(account)}
                        disabled={!currentUser || isMutating}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-md border border-red-300 bg-white text-red-700 hover:bg-red-50 text-sm font-medium disabled:opacity-50 transition-colors"
                      >
                        <UserX className="w-4 h-4" aria-hidden="true" />
                        Disable
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openConfirmDialog(account)}
                        disabled={!currentUser || isMutating}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-md bg-[#006B3C] hover:bg-[#0B7A46] text-white text-sm font-medium disabled:opacity-50 transition-colors"
                      >
                        <UserCheck className="w-4 h-4" aria-hidden="true" />
                        Enable
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {totalPages > 1 && (
            <nav
              aria-label="User accounts pagination"
              className="flex items-center justify-between pt-2 text-sm text-gray-700"
            >
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="px-3 py-2 min-h-[40px] rounded border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-50"
              >
                Previous
              </button>
              <span>
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="px-3 py-2 min-h-[40px] rounded border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-50"
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        onClose={handleDialogClose}
        onCancel={(e) => {
          if (isMutating) {
            e.preventDefault();
          }
        }}
        className="admin-modal-dialog rounded-lg border border-gray-200 bg-white p-0 shadow-xl max-w-md w-[calc(100%-2rem)]"
      >
        {pendingTarget && (
          <div className="p-6 space-y-4">
            <h1 id={dialogTitleId} className="text-lg font-bold text-gray-900">
              {pendingTarget.isActive ? 'Disable user account?' : 'Enable user account?'}
            </h1>
            <p className="text-sm text-gray-700">
              {pendingTarget.isActive
                ? `Disabling ${pendingTarget.displayName} (${pendingTarget.email}) will immediately revoke active sessions and block sign-in until re-enabled.`
                : `Enabling ${pendingTarget.displayName} (${pendingTarget.email}) will immediately restore their ability to sign in with existing credentials.`}
            </p>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                autoFocus
                onClick={cancelConfirmDialog}
                disabled={isMutating}
                className="px-4 py-2 min-h-[44px] rounded-md border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmToggle}
                disabled={isMutating}
                className={`inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[44px] rounded-md text-white text-sm font-medium disabled:opacity-60 transition-colors ${
                  pendingTarget.isActive
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#006B3C] hover:bg-[#0B7A46]'
                }`}
              >
                {isMutating ? (
                  <>
                    <Spinner
                      size="sm"
                      label={pendingTarget.isActive ? 'Disabling account...' : 'Enabling account...'}
                    />
                    {pendingTarget.isActive ? 'Disabling...' : 'Enabling...'}
                  </>
                ) : pendingTarget.isActive ? (
                  'Disable account'
                ) : (
                  'Enable account'
                )}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
};

export default AdminUsersPage;
