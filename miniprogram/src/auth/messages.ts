import { ApiError } from '../api/contract';

export function signInError(error: unknown): string {
  const messages: Record<string, string> = {
    WX_LOGIN_FAILED: '未能获取微信登录凭证，请重试。',
    INVALID_BIND_FORM: '请输入有效邮箱和原 Web 账号密码（12–128 个字符）。',
    VALIDATION_ERROR: '输入不符合要求，请检查后重试。',
    INVALID_REQUEST: '请求无效，请检查后重试。',
    WECHAT_CODE_INVALID: '微信登录凭证已失效，请在当前页面重试。',
    WECHAT_CODE_REPLAYED: '微信登录凭证已使用，请在当前页面重试。',
    INVALID_CREDENTIALS: '邮箱或密码不正确，或账号不可用。',
    WECHAT_ACCOUNT_INACTIVE: '当前微信关联的账号不可用，请联系支持。',
    WECHAT_LOGIN_BLOCKED: '当前无法使用此微信账号登录，请联系支持。',
    WECHAT_ALREADY_BOUND: '此微信或 Web 账号已有绑定，无法换绑或合并。请使用已绑定的微信登录。',
    WECHAT_LOGIN_RATE_LIMITED: '操作过于频繁，请稍后再试。',
    LOGIN_RATE_LIMITED: '操作过于频繁，请稍后再试。',
    WECHAT_UPSTREAM_ERROR: '微信服务暂时不可用，请稍后在当前页面重试。',
    WECHAT_UPSTREAM_TIMEOUT: '微信响应超时，请稍后在当前页面重试。',
    WECHAT_AUTH_UNAVAILABLE: '微信认证服务暂不可用，请稍后再试。',
    NETWORK_ERROR: '无法连接服务，请检查网络后在当前页面重试。',
    API_NOT_CONFIGURED: '小程序服务连接尚未配置，请联系开发者。',
    AUTH_BUSY: '登录正在处理，请稍候。',
    SESSION_CHANGED: '登录状态已变化，请重新选择登录方式。',
  };
  // Render only curated messages; never surface backend/native diagnostics or request data.
  return error instanceof ApiError && Object.prototype.hasOwnProperty.call(messages, error.code)
    ? messages[error.code]
    : '暂时无法登录，请稍后重试。';
}
