import { ApiError, invalidResponse, isRecord, parseCurrentSession, parseTokens, SignInChoice, WECHAT_AUTH } from './contract';

export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
export type Body = string | Record<string, unknown> | unknown[];
export interface BusinessRequest {
  path: string;
  method?: Method;
  data?: Body;
  // Only non-sensitive URL filters (e.g. food keyword or page number).
  query?: Readonly<Record<string, string | number | boolean>>;
  idempotencyKey?: string;
  ifMatch?: string;
}

export interface WireRequest {
  path: string;
  method: Method;
  data?: Body;
  headers: Record<string, string>;
}

export interface WireResponse {
  status: number;
  data?: unknown;
  headers: Readonly<Record<string, unknown>>;
}

export interface ApiResponse<T> {
  status: number;
  data: T;
  // Header names are lower-case (e.g. headers.etag).
  headers: Readonly<Record<string, string>>;
}

export type Send = (request: WireRequest) => Promise<WireResponse>;

export function createApi(send: Send) {
  async function request<T>(path: string, method: Method, data?: Body, access?: string, options?: BusinessRequest): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {};
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (access !== undefined) headers.Authorization = `Bearer ${access}`;
    addHeader(headers, 'If-Match', options?.ifMatch);
    addHeader(headers, 'Idempotency-Key', options?.idempotencyKey);
    let response: WireResponse;
    try {
      response = await send({ path, method, data, headers });
    } catch (error) {
      // Native error diagnostics may contain request metadata. Never pass them through.
      if (error instanceof ApiError && error.code === 'API_NOT_CONFIGURED') throw error;
      throw new ApiError('NETWORK_ERROR', 'Network request failed');
    }
    if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599
        || (response.status >= 300 && response.status < 400)) {
      throw new ApiError('NETWORK_ERROR', 'Network request failed');
    }
    if (response.status >= 400) {
      const payload = response.data;
      const error = isRecord(payload) ? payload.error : undefined;
      if (isRecord(error) && typeof error.code === 'string' && typeof error.message === 'string' && isRecord(error.details)) {
        throw new ApiError(error.code, error.message, response.status, error.details);
      }
      throw new ApiError('HTTP_ERROR', 'Unexpected HTTP error', response.status);
    }
    const normalized: Record<string, string> = Object.create(null);
    for (const [key, value] of Object.entries(response.headers)) {
      // Do not expose cookies through the business response object.
      if (typeof value === 'string' && key.toLowerCase() !== 'set-cookie') normalized[key.toLowerCase()] = value;
    }
    return { status: response.status, data: (response.status === 204 ? undefined : response.data) as T, headers: normalized };
  }

  return {
    async signIn(choice: SignInChoice, code: string) {
      const result = choice.kind === 'login'
        ? await request(`${WECHAT_AUTH}/login`, 'POST', { code })
        : await request(`${WECHAT_AUTH}/bind`, 'POST', { code, email: choice.email, password: choice.password });
      return parseTokens(result.data);
    },
    async refresh(refreshToken: string) {
      return parseTokens((await request(`${WECHAT_AUTH}/refresh`, 'POST', { refreshToken })).data);
    },
    async me(accessToken: string) {
      return parseCurrentSession((await request(`${WECHAT_AUTH}/me`, 'GET', undefined, accessToken)).data);
    },
    async logout(accessToken: string) {
      const result = await request(`${WECHAT_AUTH}/logout`, 'POST', undefined, accessToken);
      if (result.status !== 204) throw invalidResponse();
    },
    prepareBusiness<T>(options: BusinessRequest) {
      const method = options.method ?? 'GET';
      // Published HBTI definitions use a numeric dotted version, not a general dot in paths.
      const hbtiDefinition = method === 'GET' && /^\/api\/v1\/assessments\/hbti\/definitions\/[0-9]+\.[0-9]+\.[0-9]+(?![\s\S])/.test(options.path);
      const businessPath = /^\/api\/v1\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(options.path);
      if ((!businessPath && !hbtiDefinition) || /^\/api\/v1\/(?:admin|auth)(?:\/|$)/i.test(options.path)) {
        throw new ApiError('API_PATH_NOT_ALLOWED', 'Only business API paths are allowed');
      }
      if (method === 'GET' && options.data !== undefined) {
        throw new ApiError('API_GET_BODY_NOT_ALLOWED', 'Use non-sensitive query filters for GET requests');
      }
      const query = Object.entries(options.query ?? {}).map(([key, value]) => {
        if (!/^[a-z][a-z0-9_-]*$/i.test(key) || /token|password|secret|openid|unionid|cookie|csrf|authorization|^code$/i.test(key)) {
          throw new ApiError('API_QUERY_NOT_ALLOWED', 'Credentials must not appear in query parameters');
        }
        return `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`;
      }).join('&');
      const path = query ? `${options.path}?${query}` : options.path;
      const headers = { path, ifMatch: options.ifMatch, idempotencyKey: options.idempotencyKey };
      let body = options.data;
      if (body !== undefined && typeof body !== 'string') {
        try {
          // Capture the JSON once: UI edits while a request is queued must not change its replay.
          body = JSON.parse(JSON.stringify(body)) as Body;
        } catch {
          throw new ApiError('INVALID_REQUEST_BODY', 'Request body must be JSON serializable');
        }
      }
      return (accessToken: string) => request<T>(path, method, body, accessToken, headers);
    },
  };
}

function addHeader(headers: Record<string, string>, name: string, value: string | undefined) {
  if (value === undefined) return;
  if (!/^[\x20-\x7e]+$/.test(value)) throw new ApiError('API_HEADER_NOT_ALLOWED', 'Invalid business header');
  headers[name] = value;
}

export type Api = ReturnType<typeof createApi>;
