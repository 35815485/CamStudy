/** 统一错误码与 HTTP 状态映射；失败响应固定 {ok:false,error:{code,message}} */

export const ERROR_CODES = {
  VALIDATION_FAIL: 400,
  COMPLIANCE_REQUIRED: 400,
  BATCH_NOT_ALLOWED: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  MARK_SCHEME_REQUIRED: 422,
  RUBRIC_KEY_REQUIRED: 422,
  IMPORT_PARSE_FAILED: 422,
  AS_RESULT_REQUIRED: 400,
  CARRY_FORWARD_INVALID: 400,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  AI_UNAVAILABLE: 503,
  AI_SCORE_UNAVAILABLE: 503,
  PAPER_FETCH_DISABLED: 403,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ApiOk<T> {
  ok: true;
  data: T;
}

export interface ApiErr {
  ok: false;
  error: { code: string; message: string };
}

export type ApiResponse<T> = ApiOk<T> | ApiErr;

export function isApiOk<T>(payload: ApiResponse<T>): payload is ApiOk<T> {
  return payload.ok === true;
}
