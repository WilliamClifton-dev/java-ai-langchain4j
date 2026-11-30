const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApi } = require('../.test-build/api/http.js');
const { SessionManager } = require('../.test-build/auth/session.js');

const base = '/api/v1/auth/wechat';
const business = '/api/v1/tracking/days/2026-11-22/meals';
const now = Date.parse('2026-11-22T08:00:00Z');
function tokens(version = 1, overrides = {}) {
  return {
    userId: 'user-1', sessionId: 'session-1',
    accessToken: `access-${version}`, refreshToken: `refresh-${version}`,
    accessExpiresAt: '2026-11-22T08:15:00Z', refreshExpiresAt: '2026-12-22T08:00:00Z',
    profileInitializationRequired: true, ...overrides,
  };
}
function ok(data, headers = {}) { return { status: 200, data, headers }; }
function failure(status, code) {
  return { status, data: { error: { code, message: 'server message', details: { limit: 1 } } }, headers: {} };
}
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
function harness(handle, getCode) {
  const calls = [];
  let codeCount = 0;
  const api = createApi(async req => {
    calls.push(req);
    return handle(req.path, req);
  });
  const sessions = new SessionManager(api, async () => {
    codeCount += 1;
    return getCode ? getCode() : `code-${codeCount}`;
  }, () => now);
  return { sessions, calls, api, codeCount: () => codeCount };
}

test('cold start and path selection do not probe; binding sends one fresh code only after valid submission', async () => {
  const { sessions, calls, codeCount } = harness(() => ok(tokens(1, { profileInitializationRequired: false })));
  assert.equal(sessions.snapshot().phase, 'signed-out');
  assert.equal(codeCount(), 0);
  await assert.rejects(sessions.signIn({ kind: 'bind', email: 'invalid', password: 'short' }), { code: 'INVALID_BIND_FORM' });
  assert.equal(codeCount(), 0);
  await sessions.signIn({ kind: 'bind', email: ' test@example.test ', password: ' long password ' });
  assert.deepEqual(calls.map(({ path, method, data, headers }) => ({ path, method, data, headers })), [{
    path: `${base}/bind`, method: 'POST', data: { code: 'code-1', email: 'test@example.test', password: ' long password ' },
    headers: { 'Content-Type': 'application/json' },
  }]);
  assert.deepEqual(sessions.snapshot(), { phase: 'signed-in', userId: 'user-1', profileInitializationRequired: false });
});

test('one-click login uses only /login; an entry 401 is not refreshed and retry requests a new code', async () => {
  const { sessions, calls } = harness((_path, req) => req.data.code === 'code-1'
    ? failure(401, 'WECHAT_CODE_REPLAYED') : ok(tokens()));
  await assert.rejects(sessions.signIn({ kind: 'login' }), { status: 401, code: 'WECHAT_CODE_REPLAYED' });
  assert.equal(sessions.snapshot().phase, 'signed-out');
  await sessions.signIn({ kind: 'login' });
  assert.deepEqual(calls.map(req => [req.path, req.data]), [[`${base}/login`, { code: 'code-1' }], [`${base}/login`, { code: 'code-2' }]]);
  assert.equal(sessions.snapshot().profileInitializationRequired, true);
});

test('competing sign-in paths do not request a second code', async () => {
  const code = deferred();
  const { sessions, calls, codeCount } = harness(() => ok(tokens()), () => code.promise);
  const pending = sessions.signIn({ kind: 'login' });
  await assert.rejects(sessions.signIn({ kind: 'bind', email: 'test@example.test', password: 'valid password' }), { code: 'AUTH_BUSY' });
  code.resolve('first');
  await pending;
  assert.equal(codeCount(), 1);
  assert.deepEqual(calls.map(req => req.path), [`${base}/login`]);
});

test('concurrent 401s share one refresh and replay each request with its original data and business headers', async () => {
  const rotation = deferred();
  const refreshing = deferred();
  const { sessions, calls } = harness((path, req) => {
    if (path === `${base}/login`) return ok(tokens());
    if (path === `${base}/refresh`) { refreshing.resolve(); return rotation.promise; }
    return req.headers.Authorization === 'Bearer access-1' ? failure(401, 'UNAUTHENTICATED') : ok({ saved: true }, { etag: '"v2"' });
  });
  await sessions.signIn({ kind: 'login' });
  const write = { path: business, method: 'PUT', data: { meal: 'DINNER' }, ifMatch: '"v1"', idempotencyKey: 'op-1' };
  const first = sessions.request(write);
  const second = sessions.request({ path: business });
  await refreshing.promise;
  rotation.resolve(ok(tokens(2, { profileInitializationRequired: false })));
  const [result] = await Promise.all([first, second]);
  assert.equal(result.headers.etag, '"v2"');
  assert.equal(sessions.snapshot().profileInitializationRequired, false);
  const refreshes = calls.filter(r => r.path === `${base}/refresh`);
  assert.equal(refreshes.length, 1);
  assert.deepEqual(refreshes[0].data, { refreshToken: 'refresh-1' });
  assert.equal(refreshes[0].headers.Authorization, undefined);
  const [before, after] = calls.filter(r => r.method === 'PUT');
  assert.deepEqual(before.data, after.data);
  assert.deepEqual(after.headers, { ...before.headers, Authorization: 'Bearer access-2' });
  assert.equal(calls.filter(r => r.path === business).length, 4);
});

test('late 401 from an already rotated access token does not refresh again', async () => {
  const late = deferred();
  let firstRequest = true;
  const { sessions, calls } = harness((path, req) => {
    if (path === `${base}/login`) return ok(tokens());
    if (path === `${base}/refresh`) return ok(tokens(2));
    if (req.headers.Authorization === 'Bearer access-2') return ok({});
    if (firstRequest) { firstRequest = false; return late.promise; }
    return failure(401, 'UNAUTHENTICATED');
  });
  await sessions.signIn({ kind: 'login' });
  const pending = sessions.request({ path: business });
  await sessions.request({ path: business });
  late.resolve(failure(401, 'UNAUTHENTICATED'));
  await pending;
  assert.equal(calls.filter(r => r.path === `${base}/refresh`).length, 1);
});

for (const reason of ['rejected', 'expired', 'replay-401', 'wrong-session']) {
  test(`unrecoverable 401 clears authentication (${reason})`, async () => {
    const { sessions, calls } = harness((path) => {
      if (path === `${base}/login`) return ok(tokens(1, reason === 'expired' ? { refreshExpiresAt: '2026-11-22T08:00:00Z' } : {}));
      if (path === `${base}/refresh`) {
        if (reason === 'rejected') return failure(401, 'INVALID_REFRESH_TOKEN');
        return ok(tokens(2, reason === 'wrong-session' ? { sessionId: 'other' } : {}));
      }
      return failure(401, 'UNAUTHENTICATED');
    });
    await sessions.signIn({ kind: 'login' });
    await assert.rejects(sessions.request({ path: business }), { code: 'SESSION_EXPIRED' });
    assert.deepEqual(sessions.snapshot(), { phase: 'signed-out', reason: 'expired' });
    assert.equal(calls.filter(r => r.path === `${base}/refresh`).length, reason === 'expired' ? 0 : 1);
    assert.equal(calls.filter(r => r.path === business).length, reason === 'replay-401' ? 2 : 1);
  });
}

test('logout clears immediately, revokes using a pending rotation, and prevents stale requests crossing accounts', async () => {
  const rotation = deferred();
  const refreshing = deferred();
  const other = tokens(3, { userId: 'user-2', sessionId: 'session-2' });
  const { sessions, calls } = harness((path, req) => {
    if (path === `${base}/login`) return ok(req.data.code === 'code-1' ? tokens() : other);
    if (path === `${base}/refresh`) { refreshing.resolve(); return rotation.promise; }
    if (path === `${base}/logout`) {
      assert.equal(req.headers.Authorization, 'Bearer access-2');
      assert.equal(req.data, undefined);
      return { status: 204, data: '', headers: {} };
    }
    return failure(401, 'UNAUTHENTICATED');
  });
  await sessions.signIn({ kind: 'login' });
  const old = sessions.request({ path: business });
  const cancelled = assert.rejects(old, { code: 'SESSION_CHANGED' });
  await refreshing.promise;
  const logout = sessions.logout();
  assert.deepEqual(sessions.snapshot(), { phase: 'signed-out', reason: 'logout' });
  await sessions.signIn({ kind: 'login' });
  rotation.resolve(ok(tokens(2)));
  await cancelled;
  assert.equal(await logout, 'revoked');
  assert.equal(sessions.snapshot().userId, 'user-2');
  assert.equal(calls.filter(r => r.path === business).length, 1);
});

test('logout with an expired access refreshes once for revocation without restoring local state', async () => {
  const { sessions, calls } = harness((path, req) => {
    if (path === `${base}/login`) return ok(tokens());
    if (path === `${base}/refresh`) return ok(tokens(2));
    return req.headers.Authorization === 'Bearer access-1' ? failure(401, 'UNAUTHENTICATED') : { status: 204, headers: {} };
  });
  await sessions.signIn({ kind: 'login' });
  const logout = sessions.logout();
  assert.equal(sessions.snapshot().phase, 'signed-out');
  assert.equal(await logout, 'revoked');
  assert.deepEqual(calls.map(r => r.path), [`${base}/login`, `${base}/logout`, `${base}/refresh`, `${base}/logout`]);
});

test('a late login response does not restore the session after logout', async () => {
  const response = deferred();
  const sent = deferred();
  const { sessions } = harness(() => { sent.resolve(); return response.promise; });
  const result = assert.rejects(sessions.signIn({ kind: 'login' }), { code: 'SESSION_CHANGED' });
  await sent.promise;
  await sessions.logout();
  response.resolve(ok(tokens()));
  await result;
  assert.equal(sessions.snapshot().phase, 'signed-out');
});

test('network logout failure is reported as local-only', async () => {
  const { sessions } = harness((path) => {
    if (path === `${base}/login`) return ok(tokens());
    throw new Error('private native request diagnostics');
  });
  await sessions.signIn({ kind: 'login' });
  assert.equal(await sessions.logout(), 'local-only');
  assert.equal(sessions.snapshot().phase, 'signed-out');
});

test('/me updates the initialization flag without exposing tokens in snapshots', async () => {
  const { sessions } = harness((path) => path === `${base}/login` ? ok(tokens()) : ok({
    userId: 'user-1', sessionId: 'session-1', accountStatus: 'ACTIVE',
    accessExpiresAt: '2026-11-22T08:15:00Z', profileInitializationRequired: false,
  }));
  await sessions.signIn({ kind: 'login' });
  assert.equal((await sessions.me()).profileInitializationRequired, false);
  assert.deepEqual(sessions.snapshot(), { phase: 'signed-in', userId: 'user-1', profileInitializationRequired: false });
});

test('business transport refuses Web auth, admin, foreign and ambiguous paths, forwarding only approved headers', async () => {
  const { sessions, calls } = harness((path) => path === `${base}/login` ? ok(tokens()) : ok({}));
  await sessions.signIn({ kind: 'login' });
  for (const path of ['/api/v1/auth/session', '/api/v1/auth/wechat/login', '/api/v1/Admin/foods', '/api/v1/foods/../admin', '/api/v1/foods%2f..', '//hbti.test/api/v1/foods', '/api/v1/foods?token=x']) {
    await assert.rejects(sessions.request({ path }), { code: 'API_PATH_NOT_ALLOWED' });
  }
  await sessions.request({ path: '/api/v1/foods', query: { keyword: '米&饭' }, headers: { Cookie: 'x', 'X-CSRF-Token': 'x', Authorization: 'Bearer web' } });
  assert.deepEqual(calls.slice(1).map(r => [r.path, r.headers]), [['/api/v1/foods?keyword=%E7%B1%B3%26%E9%A5%AD', { Authorization: 'Bearer access-1' }]]);
});

test('non-401 responses preserve the documented error structure and never refresh', async () => {
  const { sessions, calls } = harness((path) => path === `${base}/login` ? ok(tokens()) : failure(409, 'PROFILE_REQUIRED'));
  await sessions.signIn({ kind: 'login' });
  await assert.rejects(sessions.request({ path: business }), { status: 409, code: 'PROFILE_REQUIRED', message: 'server message', details: { limit: 1 } });
  assert.equal(calls.length, 2);
  assert.equal(sessions.snapshot().phase, 'signed-in');
});

test('write replay uses a snapshot of the original JSON and headers', async () => {
  const refreshing = deferred();
  const rotation = deferred();
  const { sessions, calls } = harness((path, req) => {
    if (path === `${base}/login`) return ok(tokens());
    if (path === `${base}/refresh`) { refreshing.resolve(); return rotation.promise; }
    return req.headers.Authorization === 'Bearer access-1' ? failure(401, 'UNAUTHENTICATED') : ok({});
  });
  await sessions.signIn({ kind: 'login' });
  const write = { path: business, method: 'POST', data: { items: [{ amount: 100 }] }, idempotencyKey: 'before' };
  const pending = sessions.request(write);
  await refreshing.promise;
  write.data.items[0].amount = 200;
  write.idempotencyKey = 'after';
  rotation.resolve(ok(tokens(2)));
  await pending;
  const writes = calls.filter(req => req.path === business);
  assert.deepEqual(writes.map(req => req.data), [{ items: [{ amount: 100 }] }, { items: [{ amount: 100 }] }]);
  assert.deepEqual(writes.map(req => req.headers['Idempotency-Key']), ['before', 'before']);
});

test('GET data and credential query keys are rejected without sending a request', async () => {
  const { sessions, calls } = harness(() => ok(tokens()));
  await sessions.signIn({ kind: 'login' });
  await assert.rejects(sessions.request({ path: '/api/v1/foods', data: { password: 'not-in-url' } }), { code: 'API_GET_BODY_NOT_ALLOWED' });
  await assert.rejects(sessions.request({ path: '/api/v1/foods', query: { accessToken: 'not-in-url' } }), { code: 'API_QUERY_NOT_ALLOWED' });
  assert.equal(calls.length, 1);
});

test('late PROFILE_REQUIRED tracking responses cannot reopen the gate after profile sync', async () => {
  const delayed = deferred();
  const initialized = tokens(1, { profileInitializationRequired: false });
  const { sessions } = harness(path => {
    if (path === `${base}/login`) return ok(initialized);
    if (path === `${base}/me`) return ok({ ...initialized, accountStatus: 'ACTIVE' });
    if (path === business) return delayed.promise;
    return failure(409, 'PROFILE_REQUIRED');
  });
  await sessions.signIn({ kind: 'login' });
  const late = sessions.request({ path: business });
  await assert.rejects(sessions.request({ path: '/api/v1/tracking/days/2026-11-22' }), { code: 'PROFILE_REQUIRED' });
  assert.equal(sessions.snapshot().profileInitializationRequired, true);
  await sessions.me();
  delayed.resolve(failure(409, 'PROFILE_REQUIRED'));
  await assert.rejects(late, { code: 'PROFILE_REQUIRED' });
  assert.equal(sessions.snapshot().profileInitializationRequired, false);
});
