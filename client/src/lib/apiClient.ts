export interface ApiErrorDetail {
  field?: string;
  issue: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
    requestId: string;
  };
}

export class ApiClientError extends Error {
  code: string;
  details?: ApiErrorDetail[];
  requestId: string;
  status: number;

  constructor(status: number, errorData: ApiErrorResponse['error']) {
    super(errorData.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = errorData.code;
    this.details = errorData.details;
    this.requestId = errorData.requestId;
  }
}

const TOKEN_KEY = 'auth_token';

export const authStorage = {
  getToken: () => sessionStorage.getItem(TOKEN_KEY),
  setToken: (token: string) => sessionStorage.setItem(TOKEN_KEY, token),
  clearToken: () => sessionStorage.removeItem(TOKEN_KEY),
};

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export async function apiFetch<T = unknown>(
  endpoint: string,
  options: RequestInit = {}
): Promise<{ data: T; meta?: PaginationMeta }> {
  const token = authStorage.getToken();
  const headers = new Headers(options.headers || {});

  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  // Prepend /api/v1 if not absolute or already starting with /api
  let url = endpoint;
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    if (!url.startsWith('/api')) {
      url = `/api/v1${url.startsWith('/') ? '' : '/'}${url}`;
    }
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (response.status === 204) {
    return { data: null as unknown as T };
  }

  const responseData = await response.json().catch(() => null);

  if (!response.ok) {
    if (response.status === 401) {
      authStorage.clearToken();
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
        window.location.href = '/login?sessionEnded=true';
      }
    }

    const errorPayload = responseData?.error || {
      code: 'INTERNAL_ERROR',
      message: response.statusText || 'Request failed',
      requestId: response.headers.get('x-request-id') || 'unknown',
    };

    throw new ApiClientError(response.status, errorPayload);
  }

  return responseData;
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const match = header.match(/filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i);
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1].trim());
  } catch {
    return match[1].trim();
  }
}

export async function apiDownloadBlob(
  endpoint: string
): Promise<{ blob: Blob; filename: string }> {
  const token = authStorage.getToken();
  const headers = new Headers();

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let url = endpoint;
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    if (!url.startsWith('/api')) {
      url = `/api/v1${url.startsWith('/') ? '' : '/'}${url}`;
    }
  }

  const response = await fetch(url, {
    method: 'GET',
    headers,
  });

  if (!response.ok) {
    if (response.status === 401) {
      authStorage.clearToken();
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
        window.location.href = '/login?sessionEnded=true';
      }
    }

    const responseData = await response.json().catch(() => null);
    const errorPayload = responseData?.error || {
      code: 'INTERNAL_ERROR',
      message: response.statusText || 'Download failed',
      requestId: response.headers.get('x-request-id') || 'unknown',
    };

    throw new ApiClientError(response.status, errorPayload);
  }

  const blob = await response.blob();
  const filename =
    parseContentDispositionFilename(response.headers.get('content-disposition')) ?? 'export.csv';

  return { blob, filename };
}

