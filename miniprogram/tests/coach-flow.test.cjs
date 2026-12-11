const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const home = 'pages/home/index';
const coach = 'pages/coach/index';
const profile = 'pages/profile/index';
const login = 'pages/login/index';
const caps = '/api/v1/coach/capabilities';
const messages = '/api/v1/coach/messages';
const wechat = '/api/v1/auth/wechat';
const tokens = (version, required = false) => ({
  userId: 'same-user', sessionId: 'test-session', accessToken: `test-access-${version}`, refreshToken: `test-refresh-${version}`,
  accessExpiresAt: '2099-01-01T00:00:00Z', refreshExpiresAt: '2099-01-02T00:00:00Z', profileInitializationRequired: required,
});
const online = { available: true, mode: 'LOCAL', message: 'Available' };
const error = (code) => ({ error: { code, message: 'do not show server diagnostics', details: {} } });
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const definitions = {};
  const requests = [];
  const queue = [];
  const stack = [];
  let app;
  let randomSeed = 0;
  let delayedRandom;
  let delayRandom = false;
  global.getCurrentPages = () => stack;
  global.App = definition => { app = definition; };
  global.wx = {
    login(options) { options.success({ code: 'test-code' }); },
    getRandomValues({ length, success }) {
      assert.equal(length, 16);
      const randomValues = new Uint8Array(length).fill(++randomSeed).buffer;
      if (delayRandom) delayedRandom = () => success({ randomValues });
      else success({ randomValues });
    },
    request(options) {
      const path = new URL(options.url).pathname;
      requests.push({ path, method: options.method, headers: options.header, data: options.data });
      const finish = (statusCode, data) => options.success({ statusCode, data, header: {} });
      // Business data for the home page is unrelated to these coach flows.
      if (path === '/api/v1/profile') finish(200, { timeZone: 'Asia/Shanghai' });
      else if (path.endsWith('/active')) finish(404, error('PLAN_VERSION_NOT_FOUND'));
      else if (path.endsWith('/meals')) finish(200, { nutritionSource: 'NONE', meals: [], nutrition: null, mealTotals: null });
      else if (path.startsWith('/api/v1/tracking/days/')) {
        finish(200, { localDate: path.split('/').at(-1), metric: null, nutrition: null, trainingSessions: [], trainingMinutes: 0 });
      } else {
        const expected = queue.shift();
        assert.ok(expected, `Unexpected request: ${path}`);
        assert.equal(path, expected.path);
        if ('reply' in expected) expected.reply = finish;
        else finish(expected.status, typeof expected.data === 'function' ? expected.data(options.data) : expected.data);
      }
      return { onHeadersReceived() {} };
    },
    navigateTo({ url }) { show(url.slice(1)); },
    reLaunch({ url, success }) { show(url.slice(1), true); success?.(); },
    showToast({ title }) { assert.fail(`Unexpected toast: ${title}`); },
    setStorage() { assert.fail('Coach must not persist data'); },
    setStorageSync() { assert.fail('Coach must not persist data'); },
  };
  const config = require('../.test-build/config.js');
  config.API_TRANSPORT = 'origin';
  config.API_ORIGIN = 'https://hbti.test';
  require('../.test-build/app.js');
  for (const route of [home, coach]) {
    global.Page = definition => { definitions[route] = definition; };
    require(`../.test-build/${route}.js`);
  }
  definitions[login] = { data: {} };
  definitions[profile] = { data: {} };
  const { session } = require('../.test-build/auth/runtime.js');
  function show(route, replace = false) {
    stack.at(-1)?.onHide?.();
    if (replace) while (stack.length) stack.pop().onUnload?.();
    const page = { ...definitions[route], route, data: { ...definitions[route].data }, setData(data) { Object.assign(this.data, data); } };
    stack.push(page);
    page.onLoad?.({});
    page.onShow?.();
    return page;
  }
  function push(path, status, data) { queue.push({ path, status, data }); }
  function hold(path) { const request = { path, reply: null }; queue.push(request); return request; }
  async function signIn(version, required) {
    push(`${wechat}/login`, 200, tokens(version, required));
    await session.signIn({ kind: 'login' });
  }
  app.onLaunch();
  return {
    show, push, hold, session, requests, queue, signIn, current: () => stack.at(-1), stack,
    back() { stack.pop().onUnload(); stack.at(-1).onShow(); },
    delayRandom() { delayRandom = true; },
    releaseRandom() { delayRandom = false; delayedRandom(); },
  };
}
const input = (page, value) => page.inputDraft({ detail: { value } });
const reply = ({ conversationId, scene }, answer = '先从记录开始。') => ({ conversationId, scene, answer });

// These helpers run real compiled Page handlers, runtime and request transport against a fake wx host.
test('home → coach, capability states, sends, refresh/replay and protected page lifecycle', async () => {
  const h = setup();
  const src = join(__dirname, '../src');
  assert.match(readFileSync(join(src, `${home}.wxml`), 'utf8'), /bindtap="openCoach"/);
  const direct = h.show(coach);
  assert.equal(h.current().route, login);
  assert.equal(direct.data.ready, false);
  assert.equal(h.requests.length, 0);

  await h.signIn(1, true);
  assert.equal(h.current().route, profile);
  const gated = h.show(coach);
  assert.equal(h.current().route, profile);
  assert.equal(gated.data.ready, false);
  assert.equal(h.requests.filter(({ path }) => path.startsWith('/api/v1/coach/')).length, 0);
  h.push(`${wechat}/logout`, 204);
  await h.session.logout();
  await h.signIn(2);
  const homePage = h.current();
  assert.equal(homePage.route, home);

  const firstCheck = h.hold(caps);
  homePage.openCoach();
  const page = h.current();
  assert.equal(page.route, coach);
  assert.equal(page.data.availability, 'checking');
  firstCheck.reply(200, { available: false, mode: 'OFFLINE', message: 'Offline' });
  await tick();
  assert.equal(page.data.availability, 'offline');
  input(page, '没有启用教练');
  await page.send();
  assert.equal(page.data.draft, '');
  h.push(caps, 503, error('SERVICE_UNAVAILABLE'));
  await page.checkAvailability();
  assert.equal(page.data.availability, 'error');
  h.push(caps, 200, online);
  await page.checkAvailability();
  assert.equal(page.data.availability, 'ready');

  page.changeScene({ detail: { value: '1' } });
  page.changeScene({ detail: { value: '99' } });
  input(page, '   ');
  assert.equal(page.data.hasMessage, false);
  await page.send();
  input(page, '  今天怎么复盘？ ');
  const firstMessage = h.hold(messages);
  const sending = page.send();
  assert.equal(page.data.pending, true);
  await page.send();
  await tick();
  const original = h.requests.at(-1);
  assert.match(original.data.conversationId, /^mp-[a-f0-9]{32}$/);
  assert.deepEqual(original.data, { conversationId: original.data.conversationId, scene: 'DAILY_CHECKIN', message: '今天怎么复盘？' });
  assert.deepEqual(original.headers, { 'Content-Type': 'application/json', Authorization: 'Bearer test-access-2' });
  assert.equal(h.requests.filter(({ path }) => path === messages).length, 1);
  h.push(`${wechat}/refresh`, 200, tokens(3));
  h.push(messages, 200, reply);
  firstMessage.reply(401, error('UNAUTHORIZED'));
  await sending;
  const replay = h.requests.at(-1);
  assert.deepEqual(replay, { ...original, headers: { ...original.headers, Authorization: 'Bearer test-access-3' } });
  assert.equal(h.current(), page);
  assert.deepEqual(page.data.turns, [{ id: 1, sceneLabel: '每日复盘', message: '今天怎么复盘？', answer: '先从记录开始。' }]);
  assert.equal(page.data.draft, '');
  assert.equal(page.data.pending, false);

  input(page, '下一步呢？');
  h.push(messages, 429, error('MODEL_RATE_LIMITED'));
  await page.send();
  assert.match(page.data.error, /频繁.*稍后/);
  assert.equal(page.data.draft, '下一步呢？');
  assert.equal(page.data.turns.length, 1);
  assert.equal(h.requests.at(-1).data.conversationId, original.data.conversationId);
  h.push(messages, 200, body => ({ ...reply(body), scene: 'GENERAL_CHAT' }));
  await page.send();
  assert.match(page.data.error, /未能确认.*草稿已保留/);
  assert.doesNotMatch(page.data.error, /server diagnostics/);
  assert.equal(page.data.draft, '下一步呢？');
  assert.equal(page.data.turns.length, 1);

  // Even a successful old response cannot restore private page state after logout and same-account login.
  const late = h.hold(messages);
  const duringLogout = page.send();
  const staleRequest = h.requests.at(-1);
  h.push(`${wechat}/logout`, 204);
  await h.session.logout();
  assert.equal(h.current().route, login);
  assert.deepEqual([page.data.ready, page.data.draft, page.data.turns.length, page.data.pending, page.data.error], [false, '', 0, false, '']);
  await h.signIn(4);
  h.push(caps, 200, online);
  h.current().openCoach();
  const freshPage = h.current();
  await tick();
  late.reply(200, reply(staleRequest.data, '迟到回复'));
  await duringLogout;
  assert.deepEqual([page.data.turns, freshPage.data.draft, freshPage.data.turns], [[], '', []]);

  // An unloaded page also drops late replies while the underlying login is still valid.
  input(freshPage, '返回前的问题');
  const lateAfterBack = h.hold(messages);
  const duringBack = freshPage.send();
  await tick();
  const oldRequest = h.requests.at(-1);
  assert.notEqual(oldRequest.data.conversationId, staleRequest.data.conversationId);
  h.back();
  lateAfterBack.reply(200, reply(oldRequest.data, '返回后迟到的回复'));
  await duringBack;
  assert.deepEqual([freshPage.data.draft, freshPage.data.turns], ['', []]);

  // Leaving while the conversation ID is being generated must not send a request afterward.
  h.push(caps, 200, online);
  h.current().openCoach();
  const leaving = h.current();
  await tick();
  const sendsBefore = h.requests.filter(({ path }) => path === messages).length;
  h.delayRandom();
  input(leaving, '尚未发送的问题');
  const beforeRequest = leaving.send();
  h.back();
  h.releaseRandom();
  await beforeRequest;
  assert.equal(h.requests.filter(({ path }) => path === messages).length, sendsBefore);

  // A stale local profile flag must yield to the authoritative 409 and replace the page stack.
  h.push(caps, 200, online);
  h.current().openCoach();
  const staleProfilePage = h.current();
  await tick();
  input(staleProfilePage, '档案已失效');
  h.push(messages, 409, error('PROFILE_REQUIRED'));
  await staleProfilePage.send();
  assert.deepEqual(h.stack.map(page => page.route), [profile]);
  assert.equal(h.session.snapshot().profileInitializationRequired, true);
  assert.deepEqual([staleProfilePage.data.draft, staleProfilePage.data.turns], ['', []]);
  assert.deepEqual(h.queue, []);
});
