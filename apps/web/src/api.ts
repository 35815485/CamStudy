import type { ApiResponse } from '@camstudy/shared';

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
  }
}

export interface ApiRequestInit extends Omit<RequestInit, 'body'> {
  json?: unknown;
  body?: BodyInit;
}

/** 生产 Worker URL（构建时注入）；本地 dev 用相对路径走 vite proxy */
const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

/** 业务接口统一 /api/v1；失败响应固定 {ok:false,error:{code,message}} */
export async function api<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const finalHeaders = new Headers(headers);
  let body = init.body;
  if (json !== undefined) {
    finalHeaders.set('content-type', 'application/json');
    body = JSON.stringify(json);
  }
  const url = `${API_BASE}${path.startsWith('/api') ? path : `/api/v1${path}`}`;
  const response = await fetch(url, {
    credentials: 'include',
    ...rest,
    headers: finalHeaders,
    body,
  });
  let payload: ApiResponse<T>;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new ApiClientError('INTERNAL', `响应不是合法 JSON（HTTP ${response.status}）`, response.status);
  }
  if (!payload.ok) throw new ApiClientError(payload.error.code, payload.error.message, response.status);
  return payload.data;
}
