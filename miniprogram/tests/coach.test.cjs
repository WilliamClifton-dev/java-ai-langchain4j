const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApi } = require('../.test-build/api/http.js');
const { SessionManager } = require('../.test-build/auth/session.js');

const coach = '/api/v1/coach';
const auth = '/api/v1/auth/wechat';
const online = { available: true, mode: 'LOCAL', message: 'Coach available' };
const turn = { conversationId: 'conversation-1', scene: 'GENERAL_CHAT', message: 'What should I do?' };
const answer = { conversationId: turn.conversationId, scene: turn.scene, answer: 'Start with your daily records.' };
const tokens = (version = 1, required = false) => ({
  userId: 'user-1', sessionId: 'session-1', accessToken: `test-access-${version}`, refreshToken: `test-refresh-${version}`,
  accessExpiresAt: '2099-01-01T00:00:00Z', refreshExpiresAt: '2099-01-02T00:00:00Z', profileInitializationRequired: required,
});
const response = (status, data) => ({ status, data, headers: {} });
const failure = (status, code) => response(status, { error: { code, message: 'raw server diagnostic', details: {} } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('coach request allowlists the three fields, checks limits and validates matching REST replies', async () => {
  const { createCoachApi } = require('../.test-build/coach/api.js');
  const calls = [];
  let result = response(200, answer);
  const api = createCoachApi(async options => { calls.push(options); return result; });
  for (const invalid of [
    { message: '   ' }, { message: ' x'.repeat(2001) }, { scene: 'SYSTEM' },
    { conversationId: '' }, { conversationId: 'x'.repeat(129) },
  ]) await assert.rejects(api.send({ ...turn, ...invalid }), { code: 'INVALID_COACH_REQUEST' });
  assert.equal(calls.length, 0);
  assert.deepEqual(await api.send({ ...turn, message: `  ${turn.message} \n`, userId: 'ignored', toolPermissions: ['ignored'] }), answer);
  assert.deepEqual(calls[0], { path: `${coach}/messages`, method: 'POST', data: turn });
  for (const invalid of [
    response(201, answer), response(200, { ...answer, answer: ' ' }), response(200, { ...answer, answer: 1 }),
    response(200, { ...answer, conversationId: 'different' }), response(200, { ...answer, scene: 'WEEKLY_REVIEW' }),
  ]) {
    result = invalid;
    await assert.rejects(api.send(turn), { code: 'INVALID_RESPONSE' });
  }
  result = response(200, { available: false, mode: 'OFFLINE', message: 'Offline' });
  assert.equal((await api.capabilities()).available, false);
  assert.deepEqual(calls.at(-1), { path: `${coach}/capabilities` });
  for (const invalid of [{ ...online, available: 'false' }, { ...online, mode: 'OFFLINE' }, { ...online, message: null }]) {
    result = response(200, invalid);
    await assert.rejects(api.capabilities(), { code: 'INVALID_RESPONSE' });
  }
});

test('coach REST requests need Bearer auth and concurrent 401s join one refresh before replay', async () => {
  const { createCoachApi } = require('../.test-build/coach/api.js');
  const requests = [];
  const refresh = deferred();
  const sessions = new SessionManager(createApi(async request => {
    requests.push(request);
    if (request.path === `${auth}/login`) return response(200, tokens());
    if (request.path === `${auth}/refresh`) return refresh.promise;
    if (request.headers.Authorization === 'Bearer test-access-1') return failure(401, 'UNAUTHORIZED');
    return response(200, request.method === 'POST' ? answer : online);
  }), async () => 'test-code');
  const api = createCoachApi(options => sessions.request(options));
  await assert.rejects(api.send(turn), { code: 'AUTH_REQUIRED' });
  assert.equal(requests.length, 0);
  await sessions.signIn({ kind: 'login' });
  const pending = Promise.all([api.capabilities(), api.send(turn)]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.filter(request => request.path === `${auth}/refresh`).length, 1);
  refresh.resolve(response(200, tokens(2)));
  assert.deepEqual(await pending, [online, answer]);
  assert.deepEqual(requests.filter(request => request.method === 'POST' && request.path.startsWith(coach))
    .map(request => [request.path, request.headers, request.data]), [1, 2].map(version => [
    `${coach}/messages`, { 'Content-Type': 'application/json', Authorization: `Bearer test-access-${version}` }, turn,
  ]));
  assert.deepEqual(requests.filter(request => request.method === 'GET').map(request => request.headers), [
    { Authorization: 'Bearer test-access-1' }, { Authorization: 'Bearer test-access-2' },
  ]);
});

test('coach profile gate blocks network traffic at sign-in and reevaluates before 401 replay', async () => {
  const { createCoachApi } = require('../.test-build/coach/api.js');
  for (const required of [true, false]) {
    const paths = [];
    const sessions = new SessionManager(createApi(async request => {
      paths.push(request.path);
      if (request.path === `${auth}/login`) return response(200, tokens(1, required));
      if (request.path === `${auth}/refresh`) return response(200, tokens(2, true));
      return failure(401, 'UNAUTHORIZED');
    }), async () => 'test-code');
    const api = createCoachApi(options => sessions.request(options));
    await sessions.signIn({ kind: 'login' });
    await assert.rejects(api.send(turn), { status: 409, code: 'PROFILE_REQUIRED' });
    await assert.rejects(api.capabilities(), { status: 409, code: 'PROFILE_REQUIRED' });
    assert.equal(sessions.snapshot().profileInitializationRequired, true);
    assert.deepEqual(paths, required ? [`${auth}/login`] : [`${auth}/login`, `${coach}/messages`, `${auth}/refresh`]);
  }
});
