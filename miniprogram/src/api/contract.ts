export const WECHAT_AUTH = '/api/v1/auth/wechat';
export const COACH_PATHS = {
  capabilities: '/api/v1/coach/capabilities',
  messages: '/api/v1/coach/messages',
} as const;

export interface SessionIdentity {
  userId: string;
  sessionId: string;
  accessExpiresAt: string;
  profileInitializationRequired: boolean;
}

export interface Tokens extends SessionIdentity {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: string;
}

export interface CurrentSession extends SessionIdentity {
  accountStatus: string;
}

export type SignInChoice =
  | { kind: 'login' }
  | { kind: 'bind'; email: string; password: string };

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireText(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  if (typeof value !== 'string' || !value.trim()) throw invalidResponse();
  return value;
}

function requireDate(data: Record<string, unknown>, key: string): string {
  const value = requireText(data, key);
  if (!Number.isFinite(Date.parse(value))) throw invalidResponse();
  return value;
}

function requireToken(data: Record<string, unknown>, key: string): string {
  const value = requireText(data, key);
  if (!/^[\x21-\x7e]+$/.test(value)) throw invalidResponse();
  return value;
}

function readIdentity(data: Record<string, unknown>): SessionIdentity {
  const required = data.profileInitializationRequired;
  if (typeof required !== 'boolean') throw invalidResponse();
  return {
    userId: requireText(data, 'userId'),
    sessionId: requireText(data, 'sessionId'),
    accessExpiresAt: requireDate(data, 'accessExpiresAt'),
    profileInitializationRequired: required,
  };
}

export function parseTokens(data: unknown): Tokens {
  if (!isRecord(data)) throw invalidResponse();
  return {
    ...readIdentity(data),
    accessToken: requireToken(data, 'accessToken'),
    refreshToken: requireToken(data, 'refreshToken'),
    refreshExpiresAt: requireDate(data, 'refreshExpiresAt'),
  };
}

export function parseCurrentSession(data: unknown): CurrentSession {
  if (!isRecord(data)) throw invalidResponse();
  return { ...readIdentity(data), accountStatus: requireText(data, 'accountStatus') };
}

export function invalidResponse(): ApiError {
  return new ApiError('INVALID_RESPONSE', 'Unexpected API response');
}

export function isUnauthorized(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 401;
}
