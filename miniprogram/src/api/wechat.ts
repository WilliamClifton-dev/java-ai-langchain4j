import { ApiError } from './contract';
import { Send } from './http';

const timeout = 10_000;

type TransportConfig =
  | { mode: 'origin'; origin: string }
  | { mode: 'cloud'; envId: string; serviceName: string };

const notConfigured = () => new ApiError('API_NOT_CONFIGURED', 'Configure the Mini Program API transport');

export function createWechatTransport(config: TransportConfig): Send {
  return config.mode === 'cloud' ? cloudTransport(config.envId, config.serviceName) : originTransport(config.origin);
}

function cloudTransport(envId: string, serviceName: string): Send {
  let initialized = false;
  return async ({ path, method, data, headers }) => {
    if (!/^[a-z0-9_-]+$/i.test(envId) || !/^[a-z][a-z0-9-]*$/.test(serviceName)
        || envId !== envId.trim() || serviceName !== serviceName.trim()
        || typeof wx.cloud?.init !== 'function' || typeof wx.cloud.callContainer !== 'function') {
      throw notConfigured();
    }
    if (!initialized) {
      // callContainer selects its own environment; don't set a global default for other cloud APIs.
      wx.cloud.init({ traceUser: false });
      initialized = true;
    }
    const res = await wx.cloud.callContainer({
      config: { env: envId },
      path,
      method,
      header: { ...headers, 'X-WX-SERVICE': serviceName },
      data,
      // Successful logout is 204 with no JSON body. Decode text after reading the status.
      dataType: 'text',
      timeout,
      followRedirect: false,
    });
    return { status: res.statusCode, data: res.statusCode === 204 ? undefined : parseCloudData(res.data), headers: res.header ?? {} };
  };
}

function parseCloudData(data: unknown): unknown {
  if (typeof data !== 'string') return data;
  try { return JSON.parse(data) as unknown; }
  catch { return data; }
}

function originTransport(origin: string): Send {
  const https = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::(\d{1,5}))?$/i.exec(origin);
  const local = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::(\d{1,5}))?$/i.exec(origin);
  const match = https ?? local;
  // Keep plain HTTP limited to loopback in Developer Tools, regardless of the domain-check setting.
  return async ({ path, method, data, headers }) => {
    if (!match || origin !== origin.trim() || /\.invalid(?::\d+)?$/i.test(origin) || (match[1] && (Number(match[1]) < 1 || Number(match[1]) > 65535))
        || (local && wx.getDeviceInfo?.().platform !== 'devtools')) {
      throw notConfigured();
    }
    return new Promise((resolve, reject) => {
      const task = wx.request({
        url: origin + path,
        method,
        data,
        header: headers,
        timeout,
        dataType: 'json',
        enableCache: false,
        redirect: 'manual',
        success: res => resolve({ status: res.statusCode, data: res.data, headers: res.header ?? {} }),
        fail: () => reject(new ApiError('NETWORK_ERROR', 'WeChat request failed')),
      });
      task.onHeadersReceived(({ statusCode, header }) => {
        // Manual redirects can have no success callback; older tools may only report Location.
        if ((statusCode >= 300 && statusCode < 400) || (!statusCode && Object.keys(header).some(key => key.toLowerCase() === 'location'))) {
          reject(new ApiError('NETWORK_ERROR', 'API redirects are not allowed'));
        }
      });
    });
  };
}

// Obtain a new code for each explicit, validated choice. Never cache it or restore a session here.
export function getWechatCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.login({
      timeout,
      success: res => resolve(res.code),
      fail: () => reject(new ApiError('WX_LOGIN_FAILED', 'WeChat login failed')),
    });
  });
}
