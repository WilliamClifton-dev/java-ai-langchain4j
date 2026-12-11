const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const auth = 'https://hbti.test/api/v1/auth/wechat';
const login = 'pages/login/index';
const bind = 'pages/bind/index';
const home = 'pages/home/index';
const profile = 'pages/profile/index';
const meal = 'pages/meal/index';
const training = 'pages/training/index';
const daily = 'pages/daily/index';
const review = 'pages/review/index';
const tokens = (required) => ({
  userId: 'user-1', sessionId: 'session-1', accessToken: 'access-1', refreshToken: 'refresh-1',
  accessExpiresAt: '2099-01-01T00:00:00Z', refreshExpiresAt: '2099-01-02T00:00:00Z',
  profileInitializationRequired: required,
});

test('native page handlers choose before getting a code; route and logout through the wx adapter', async () => {
  const requests = [];
  const notices = [];
  const responses = [];
  const definitions = {};
  const stack = [];
  let codeCount = 0;
  let app;
  global.App = definition => { app = definition; };
  global.getCurrentPages = () => stack;
  global.wx = {
    login(options) { options.success({ code: `wx-code-${++codeCount}` }); },
    request(options) {
      requests.push(options);
      const response = options.method === 'GET' && options.url.endsWith('/api/v1/profile')
        ? { status: 200, data: { timeZone: 'Asia/Shanghai' } }
        : options.method === 'GET' && options.url.endsWith('/meals')
          ? { status: 200, data: { nutritionSource: 'NONE', meals: [], nutrition: null, mealTotals: null } }
          : options.method === 'GET' && options.url.includes('/api/v1/tracking/days/')
            ? { status: 200, data: { localDate: options.url.split('/').at(-1), metric: null, nutrition: null, trainingSessions: [], trainingMinutes: 0 } }
            : options.method === 'GET' && options.url.endsWith('/api/v1/plans/active')
              ? { status: 404, data: { error: { code: 'PLAN_VERSION_NOT_FOUND', message: 'Missing', details: {} } } }
              : responses.shift();
      assert.ok(response, 'unexpected request');
      if (response.logoutOffline) queueMicrotask(() => options.fail({ errMsg: 'internal diagnostics' }));
      else if (!response.redirect) queueMicrotask(() => options.success({ statusCode: response.status, data: response.data, header: {} }));
      return {
        onHeadersReceived(listener) {
          if (response.redirect) queueMicrotask(() => listener({ header: { Location: 'https://different.test' } }));
        },
      };
    },
    navigateTo({ url }) { show(url.slice(1)); },
    reLaunch({ url, success }) { show(url.slice(1), true); success?.(); },
    showToast(options) { notices.push(options.title); },
  };
  function show(route, replace = false) {
    stack.at(-1)?.onHide?.();
    if (replace) while (stack.length) stack.pop().onUnload?.();
    const page = { ...definitions[route], route, data: { ...definitions[route].data }, setData(data) { Object.assign(this.data, data); } };
    stack.push(page);
    page.onLoad?.({});
    page.onShow();
    return page;
  }
  const config = require('../.test-build/config.js');
  config.API_TRANSPORT = 'origin';
  config.API_ORIGIN = 'https://hbti.test';
  require('../.test-build/app.js');
  for (const route of [login, bind, home, profile, meal, training, daily, review]) {
    global.Page = definition => { definitions[route] = definition; };
    require(`../.test-build/${route}.js`);
  }
  const { session } = require('../.test-build/auth/runtime.js');
  app.onLaunch();
  const loginPage = show(login);
  app.onShow();
  assert.equal(codeCount, 0);
  assert.equal(requests.length, 0);
  loginPage.chooseBind();
  assert.equal(codeCount, 0);
  assert.equal(requests.length, 0);
  const form = stack.at(-1);
  assert.equal(form.route, bind);
  await form.submit({ detail: { value: { email: 'invalid', password: 'short' } } });
  assert.match(form.data.error, /有效邮箱/);
  assert.equal(codeCount, 0);
  responses.push({ status: 200, data: tokens(false) });
  await form.submit({ detail: { value: { email: 'web@example.test', password: 'example password' } } });
  assert.equal(codeCount, 1);
  assert.deepEqual(requests.filter(r => r.url.startsWith(auth)).map(r => r.url), [`${auth}/bind`]);
  assert.deepEqual(requests[0].data, { code: 'wx-code-1', email: 'web@example.test', password: 'example password' });
  assert.equal(form.data.password, undefined);
  assert.equal(form.data.showForm, false);
  assert.equal(stack.at(-1).route, home);
  assert.equal(stack.length, 1);
  app.onShow();
  assert.equal(stack.at(-1).data.ready, true);
  assert.equal(codeCount, 1);
  responses.push({ status: 204 });
  stack.at(-1).logout();
  assert.equal(stack.at(-1).route, login);
  assert.equal(session.snapshot().phase, 'signed-out');
  assert.equal(requests.at(-1).url, `${auth}/logout`);
  assert.deepEqual(requests.at(-1).header, { Authorization: 'Bearer access-1' });
  assert.equal(requests.at(-1).redirect, 'manual');
  responses.push({ redirect: true });
  await stack.at(-1).login();
  assert.match(stack.at(-1).data.error, /无法连接服务/);
  assert.equal(session.snapshot().phase, 'signed-out');
  responses.push({ status: 200, data: tokens(true) });
  await stack.at(-1).login();
  assert.equal(requests.at(-1).url, `${auth}/login`);
  assert.deepEqual(requests.at(-1).data, { code: 'wx-code-3' });
  assert.equal(stack.at(-1).route, profile);
  responses.push({ status: 401, data: { error: { code: 'UNAUTHENTICATED', message: 'expired', details: {} } } },
    { status: 200, data: { ...tokens(false), accessToken: 'access-2', refreshToken: 'refresh-2' } }, { status: 200, data: {} });
  await session.request({ path: '/api/v1/foods' });
  assert.equal(stack.at(-1).route, home);
  responses.push({ logoutOffline: true });
  stack.at(-1).logout();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stack.at(-1).route, login);
  assert.match(notices.at(-1), /未确认撤销/);
  responses.push({ status: 200, data: tokens(false) });
  await stack.at(-1).login();
  responses.push({ status: 401, data: { error: { code: 'UNAUTHENTICATED', message: 'expired', details: {} } } },
    { status: 401, data: { error: { code: 'INVALID_REFRESH_TOKEN', message: 'expired', details: {} } } });
  await assert.rejects(session.request({ path: '/api/v1/foods' }), { code: 'SESSION_EXPIRED' });
  assert.equal(stack.at(-1).route, login);
  assert.match(stack.at(-1).data.notice, /会话已失效/);
  assert.equal(responses.length, 0);
});

test('Developer Tools project config declares the native pages and runtime assets', () => {
  const root = path.resolve(__dirname, '..');
  const json = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const project = json(path.join(root, 'project.config.json'));
  const appRoot = path.join(root, project.miniprogramRoot);
  const app = json(path.join(appRoot, 'app.json'));
  assert.equal(project.compileType, 'miniprogram');
  assert.equal(project.appid, 'touristappid');
  assert.equal(project.setting.urlCheck, true);
  for (const route of [login, bind, profile]) {
    assert.match(fs.readFileSync(path.join(appRoot, `${route}.wxml`), 'utf8'), /bindtap="openLegal"/);
  }
  assert.ok(project.setting.useCompilerPlugins.includes('typescript'));
  assert.deepEqual(app.pages, [login, bind, home, profile, meal, training, daily, review, 'pages/plan/index', 'pages/hbti/index', 'pages/coach/index', 'pages/legal/index']);
  for (const route of app.pages) {
    json(path.join(appRoot, `${route}.json`));
    for (const extension of ['ts', 'wxml']) assert.ok(fs.existsSync(path.join(appRoot, `${route}.${extension}`)));
  }
});


test('form errors expose only locally authored corrections, never exception diagnostics', () => {
  const { FormValidationError, formError } = require('../.test-build/ui/form-error.js');
  const { ApiError } = require('../.test-build/api/contract.js');
  const local = '请输入体重。';
  assert.equal(formError(new FormValidationError(local)), local);
  for (const error of [new TypeError('private diagnostic'), new ApiError('BAD_INPUT', 'private diagnostic'), 'private diagnostic', null]) {
    assert.match(formError(error), /核对填写内容/);
    assert.doesNotMatch(formError(error), /private diagnostic/);
  }
});
