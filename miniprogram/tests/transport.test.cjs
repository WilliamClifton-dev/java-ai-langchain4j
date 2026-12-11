const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApi } = require('../.test-build/api/http.js');
const { createWechatTransport } = require('../.test-build/api/wechat.js');
const { SessionManager } = require('../.test-build/auth/session.js');

const cloudTarget = { mode: 'cloud', envId: 'test_env-123', serviceName: 'hbti-api' };
const wire = { path: '/api/v1/profile', method: 'GET', headers: {} };
const auth = '/api/v1/auth/wechat';
const response = (statusCode, data, header = {}) => ({ statusCode, data, header });
const remote = (status, code) => response(status, { error: { code, message: 'service failure', details: {} } });
const tokens = n => ({ userId: 'test-user', sessionId: 'test-session', accessToken: `fake-access-${n}`, refreshToken: `fake-refresh-${n}`,
  accessExpiresAt: '2099-01-01T00:00:00Z', refreshExpiresAt: '2099-02-01T00:00:00Z', profileInitializationRequired: false });

function cloudMock(handle) {
  const inits = [], calls = [];
  global.wx = {
    cloud: {
      init(config) { inits.push(config); },
      async callContainer(params) { calls.push(params); return handle(params); },
    },
    request() { assert.fail('cloud must not fall back to wx.request'); },
  };
  return { inits, calls };
}

test('cloud transport preserves relative paths, encoded query, Bearer and business headers; 401 single-flight uses the same route', async () => {
  const { inits, calls } = cloudMock(({ path, header }) => {
    if (path === `${auth}/login`) return response(200, JSON.stringify(tokens(1)));
    if (path === `${auth}/refresh`) return response(200, tokens(2));
    if (path === `${auth}/logout`) return response(204, '');
    if (header.Authorization === 'Bearer fake-access-1') return remote(401, 'UNAUTHENTICATED');
    return response(200, { saved: true }, { ETag: '"2"', 'sEt-CoOkIe': 'ignored' });
  });
  const session = new SessionManager(createApi(createWechatTransport(cloudTarget)), async () => 'fake-code');
  assert.deepEqual(inits, []);
  assert.deepEqual(calls, []);
  await session.signIn({ kind: 'login' });
  const [write, read] = await Promise.all([
    session.request({ path: '/api/v1/tracking/days/2026-11-29/meals/meal-1', method: 'PUT', data: { mealType: 'DINNER' },
      ifMatch: '"1"', idempotencyKey: 'write-1' }),
    session.request({ path: '/api/v1/foods', query: { keyword: '牛 奶&', page: 1 } }),
  ]);
  assert.equal(write.headers.etag, '"2"');
  assert.equal(read.headers['set-cookie'], undefined);
  assert.deepEqual(inits, [{ traceUser: false }]);
  assert.equal(calls.filter(r => r.path === `${auth}/refresh`).length, 1);
  assert.deepEqual(calls[0].data, { code: 'fake-code' });
  assert.equal(calls[0].header.Authorization, undefined);
  const refresh = calls.find(r => r.path === `${auth}/refresh`);
  assert.deepEqual(refresh.data, { refreshToken: 'fake-refresh-1' });
  assert.equal(refresh.header.Authorization, undefined);
  const writes = calls.filter(r => r.method === 'PUT');
  assert.deepEqual(writes.map(r => r.header.Authorization), ['Bearer fake-access-1', 'Bearer fake-access-2']);
  for (const { data, header } of writes) {
    assert.deepEqual(data, { mealType: 'DINNER' });
    assert.equal(header['If-Match'], '"1"');
    assert.equal(header['Idempotency-Key'], 'write-1');
  }
  const reads = calls.filter(r => r.path.startsWith('/api/v1/foods'));
  assert.deepEqual(reads.map(r => r.path), Array(2).fill('/api/v1/foods?keyword=%E7%89%9B%20%E5%A5%B6%26&page=1'));
  assert.ok(reads.every(r => r.data === undefined));
  assert.equal(await session.logout(), 'revoked');
  assert.equal(calls.at(-1).header.Authorization, 'Bearer fake-access-2');
  for (const { config, header, path, followRedirect, dataType } of calls) {
    assert.deepEqual(config, { env: cloudTarget.envId });
    assert.equal(header['X-WX-SERVICE'], cloudTarget.serviceName);
    assert.equal(followRedirect, false);
    assert.equal(dataType, 'text');
    assert.ok(path.startsWith('/api/v1/'));
    assert.ok(!Object.keys(header).some(key => /cookie|csrf/i.test(key)));
  }
});

test('cloud rejects redirects and sanitizes SDK rejection without falling back; server conflict is preserved', async () => {
  const { calls } = cloudMock(({ path }) => {
    if (path.endsWith('/redirect')) return response(302, {}, { Location: 'https://other.test' });
    if (path.endsWith('/bad-reply')) return { data: {} };
    if (path.endsWith('/conflict')) return remote(412, 'MEAL_VERSION_CONFLICT');
    throw { errMsg: 'private cloud diagnostics' };
  });
  const api = createApi(createWechatTransport(cloudTarget));
  for (const suffix of ['redirect', 'bad-reply', 'reject']) {
    const send = api.prepareBusiness({ path: `/api/v1/${suffix}` });
    await assert.rejects(send('fake-access'), { code: 'NETWORK_ERROR', message: 'Network request failed' });
  }
  await assert.rejects(api.prepareBusiness({ path: '/api/v1/conflict' })('fake-access'), { code: 'MEAL_VERSION_CONFLICT', status: 412 });
  assert.equal(calls.length, 4);
});

test('cloud placeholders, unsafe routing configuration and unavailable cloud SDK fail closed', async () => {
  const { inits, calls } = cloudMock(() => response(200));
  for (const options of [{ envId: '' }, { serviceName: '' }, { envId: 'fake.test/url' }, { serviceName: 'fake\r\nheader' }, { serviceName: 'fake\n' }]) {
    const api = createApi(createWechatTransport({ ...cloudTarget, ...options }));
    await assert.rejects(api.me('fake-access'), { code: 'API_NOT_CONFIGURED' });
  }
  assert.deepEqual(inits, []);
  assert.deepEqual(calls, []);
  delete wx.cloud;
  await assert.rejects(createApi(createWechatTransport(cloudTarget)).me('fake-access'), { code: 'API_NOT_CONFIGURED' });
});

test('origin mode preserves HTTPS; insecure HTTP is restricted to loopback in Developer Tools', async () => {
  const calls = [];
  let platform = 'devtools';
  global.wx = {
    getDeviceInfo: () => ({ platform }),
    cloud: { init() { assert.fail('origin mode must not initialize cloud'); } },
    request(options) {
      calls.push(options);
      options.success(response(200, { ok: true }));
      return { onHeadersReceived() {} };
    },
  };
  const transport = origin => createWechatTransport({ mode: 'origin', origin });
  for (const origin of ['https://hbti.test', 'http://127.0.0.1:8080', 'http://localhost:8080']) {
    await transport(origin)(wire);
    assert.equal(calls.at(-1).url, origin + wire.path);
    assert.equal(calls.at(-1).redirect, 'manual');
  }
  for (const origin of ['https://api.example.invalid', 'https://user:secret@hbti.test', 'https://hbti.test/path', 'https://hbti.test/',
    'http://hbti.test:8080', 'http://localhost.evil.test:8080', 'http://192.168.1.2:8080', 'http://127.0.0.1:65536']) {
    await assert.rejects(transport(origin)(wire), { code: 'API_NOT_CONFIGURED' });
  }
  platform = 'android';
  await assert.rejects(transport('http://127.0.0.1:8080')(wire), { code: 'API_NOT_CONFIGURED' });
  assert.equal(calls.length, 3);
});

test('runtime selects the configured cloud target without consulting API_ORIGIN', async () => {
  const config = require('../.test-build/config.js');
  assert.equal(config.API_TRANSPORT, 'cloud');
  assert.equal(config.API_ORIGIN, 'https://api.example.invalid');
  assert.equal(config.CLOUD_ENV_ID, '');
  assert.equal(config.CLOUD_SERVICE_NAME, '');
  const { calls } = cloudMock(({ path }) => {
    assert.equal(path, `${auth}/login`);
    return response(200, tokens(1));
  });
  wx.login = ({ success }) => success({ code: 'runtime-test-code' });
  config.CLOUD_ENV_ID = cloudTarget.envId;
  config.CLOUD_SERVICE_NAME = cloudTarget.serviceName;
  const { session } = require('../.test-build/auth/runtime.js');
  await session.signIn({ kind: 'login' });
  assert.equal(session.snapshot().phase, 'signed-in');
  assert.deepEqual(calls.map(r => [r.config.env, r.header['X-WX-SERVICE'], r.path]), [[cloudTarget.envId, cloudTarget.serviceName, `${auth}/login`]]);
});

test('only a versioned HBTI definition GET is exempted from the business dot-path rule', async () => {
  const path = '/api/v1/assessments/hbti/definitions/1.0.0';
  const { calls } = cloudMock(params => params.path === `${auth}/login` ? response(200, tokens(1)) : response(200, {}));
  const session = new SessionManager(createApi(createWechatTransport(cloudTarget)), async () => 'fake-code');
  await session.signIn({ kind: 'login' });
  await session.request({ path });
  assert.equal(calls.at(-1).path, path);
  assert.equal(calls.at(-1).method, 'GET');
  assert.equal(calls.at(-1).header.Authorization, 'Bearer fake-access-1');
  for (const options of [
    { path, method: 'POST' }, { path: `${path}\n` }, { path: `${path}/extra` }, { path: path.replace('1.0.0', '1%2E0%2E0') },
    { path: path.replace('1.0.0', '..') }, { path: `${path}/../../profile` }, { path: '/api/v1/profile/1.0.0' },
    { path: '/api/v1/admin' }, { path: '/api/v1/auth/wechat/me' },
  ]) await assert.rejects(session.request(options), { code: 'API_PATH_NOT_ALLOWED' });
  assert.equal(calls.length, 2);
});
