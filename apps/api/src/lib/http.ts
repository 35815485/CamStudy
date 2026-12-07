import type { z } from 'zod';
import { ERROR_CODES, type ErrorCode } from '@camstudy/shared';

/** 统一响应：成功 {ok:true,data}；失败 {ok:false,error:{code,message}} */

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: ErrorCode | string, message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status ?? (ERROR_CODES as Record<string, number>)[code] ?? 400;
  }
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

export function ok(data: unknown = {}, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify({ ok: true, data: data ?? {} }), {
    status,
    headers: { ...JSON_HEADERS, ...(extraHeaders ?? {}) },
  });
}

export function fail(code: string, message: string, status?: number): Response {
  const httpStatus = status ?? (ERROR_CODES as Record<string, number>)[code] ?? 400;
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status: httpStatus,
    headers: JSON_HEADERS,
  });
}

export function toResponse(error: unknown): Response {
  if (error instanceof ApiError) return fail(error.code, error.message, error.status);
  const message = error instanceof Error ? error.message : '服务内部错误';
  return fail('INTERNAL', message, 500);
}

function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length ? issue.path.join('.') : 'body'}: ${issue.message}`)
    .join('; ');
}

export async function parseJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ApiError('VALIDATION_FAIL', '请求体不是合法 JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ApiError('VALIDATION_FAIL', formatZodError(parsed.error));
  return parsed.data;
}

export function parseQuery<T>(query: Record<string, string>, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(query);
  if (!parsed.success) throw new ApiError('VALIDATION_FAIL', formatZodError(parsed.error));
  return parsed.data;
}
