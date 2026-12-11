const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { test } = require('node:test');

const auth = '/api/v1/auth/wechat';
const [login, bind, profile, home, meal, training, daily, review, plan, hbti] = ['login', 'bind', 'profile', 'home', 'meal', 'training', 'daily', 'review', 'plan', 'hbti'].map(page => `pages/${page}/index`);
const legal = 'pages/legal/index';
const USER = 'test-user';
const ID = '11111111-0000-4000-8000-000000000001';
const FOOD_G = '11111111-0000-4000-8000-000000000002';
const FOOD_ML = '11111111-0000-4000-8000-000000000003';
const ITEM_A = '11111111-0000-4000-8000-000000000004';
const ITEM_B = '11111111-0000-4000-8000-000000000005';
const OLD_REVIEW = '11111111-0000-4000-8000-000000000006';
const activePlanPath = '/api/v1/plans/active';
const reviewPath = '/api/v1/tracking/weekly-reviews';
const identity = { userId: USER, sessionId: 'session', accessExpiresAt: '2099-01-01T00:00:00Z' };
const tokens = required => ({ ...identity, accessToken: 'test-only-access', refreshToken: 'test-only-refresh',
  refreshExpiresAt: '2099-01-02T00:00:00Z', profileInitializationRequired: required });
const res = (status, data, header = {}) => ({ status, data, header });
const reject = (status, code) => res(status, { error: { code, message: 'internal message', details: {} } });
const tick = () => new Promise(resolve => setImmediate(resolve));
const event = (value, dataset = {}) => ({ detail: { value }, currentTarget: { dataset } });
const food = (id, name, basisUnit) => ({ id, name, basisUnit, basisQuantity: 100, active: true, brand: null,
  caloriesKcal: 44, proteinG: 2, carbohydrateG: 3, fatG: 4, fiberG: null, sodiumMg: 0 });
const oats = food(FOOD_G, '燕麦', 'G');
const milk = food(FOOD_ML, '牛奶', 'ML');
const totals = { energyKcal: 33, proteinG: 1, carbohydrateG: 2, fatG: 3, fiberG: null, sodiumMg: 0 };
const item = (entry, id, amount) => ({ id, foodId: entry.id, amount, unit: entry.basisUnit, snapshot: entry, contribution: totals });
function snapshot(date, version, items) { return { id: ID, localDate: date, mealType: 'BREAKFAST', localTime: '08:00:30', version, items, subtotal: totals }; }
const dayPath = date => `/api/v1/tracking/days/${date}/meals`;
const summaryPath = date => `/api/v1/tracking/days/${date}`;
const summaryDate = path => /^\/api\/v1\/tracking\/days\/(\d{4}-\d{2}-\d{2})$/.exec(path)?.[1];
const summary = (localDate, trainingSessions = [], trainingMinutes = 0) => ({ localDate, metric: null, nutrition: null, trainingSessions, trainingMinutes });
const setData = (data, patch) => {
  for (const [key, value] of Object.entries(patch)) {
    const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
    const field = parts.pop();
    parts.reduce((obj, key) => obj[key], data)[field] = structuredClone(value);
  }
};

function mount(handle) {
  for (const cache of Object.keys(require.cache)) if (cache.includes('.test-build')) delete require.cache[cache];
  const definitions = new Map();
  const stack = [], requests = [], failures = [];
  let app;
  function show(url, replace = false, events = {}) {
    const [route, query] = url.slice(1).split('?');
    stack.at(-1)?.onHide?.();
    if (replace) while (stack.length) stack.pop().onUnload?.();
    const definition = definitions.get(route);
    assert.ok(definition, `unexpected page: ${route}`);
    const page = { ...definition, route, data: structuredClone(definition.data), setData(patch) { setData(this.data, patch); } };
    page.getOpenerEventChannel = () => ({ emit: (key, ...args) => events[key]?.(...args) });
    stack.push(page);
    page.onLoad?.(Object.fromEntries(new URLSearchParams(query)));
    page.onShow?.();
    return page;
  }
  global.App = value => { app = value; };
  global.getCurrentPages = () => stack;
  global.wx = {
    login({ success }) { success({ code: 'fake-test-code' }); },
    request(options) {
      const url = new URL(options.url);
      const request = { method: options.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: options.header, body: options.data };
      requests.push(request);
      queueMicrotask(async () => {
        try {
          const response = await handle(request) ?? (summaryDate(request.path) && res(200, summary(summaryDate(request.path)))
            || (request.path === activePlanPath && reject(404, 'PLAN_VERSION_NOT_FOUND')));
          assert.ok(response, `${options.method} ${url.pathname} unexpected`);
          if (response.offline) options.fail({});
          else options.success({ statusCode: response.status, data: response.data, header: response.header });
        } catch (error) { failures.push(error); options.fail({}); }
      });
      return { onHeadersReceived() {} };
    },
    showModal({ success }) { success({ confirm: true }); },
    showToast() {},
    navigateTo({ url, events }) { show(url, false, events); },
    reLaunch({ url, success }) { show(url, true); success?.(); },
    navigateBack({ delta = 1, fail } = {}) {
      if (stack.length <= delta) { fail?.(); return; }
      stack.at(-1)?.onHide?.();
      for (let i = 0; i < delta; i++) stack.pop().onUnload?.();
      stack.at(-1)?.onShow?.();
    },
  };
  const config = require('../.test-build/config.js');
  config.API_TRANSPORT = 'origin';
  config.API_ORIGIN = 'https://hbti.test';
  require('../.test-build/app.js');
  for (const route of [login, bind, profile, home, meal, training, daily, review, plan, hbti, legal]) {
    global.Page = value => definitions.set(route, value);
    require(`../.test-build/${route}.js`);
  }
  app.onLaunch();
  show(`/${login}`);
  return { page: () => stack.at(-1), app, requests, show,
    check(accessTokens = ['test-only-access']) {
      assert.deepEqual(failures, []);
      for (const request of requests.filter(r => r.path !== `${auth}/login`)) {
        assert.ok(accessTokens.some(token => request.headers.Authorization === `Bearer ${token}`));
        assert.ok(!Object.keys(request.headers).some(key => /cookie|csrf/i.test(key)));
      }
      assert.doesNotMatch(JSON.stringify(stack.map(p => p.data)), /test-only-(?:access|refresh)/);
    } };
}

const none = date => ({ localDate: date, nutritionSource: 'NONE', meals: [], nutrition: null, mealTotals: null });
const recorded = (date, meal) => ({ ...none(date), nutritionSource: 'MEALS', meals: [meal], nutrition: totals, mealTotals: totals });
const manual = date => ({ ...none(date), nutritionSource: 'MANUAL', nutrition: totals });

test('home keeps daily records usable during plan loading, no-plan and network states and retries the plan alone', async () => {
  let finishPlan;
  let planReads = 0;
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if (path === activePlanPath) {
      if (++planReads === 1) return new Promise(resolve => { finishPlan = resolve; });
      if (planReads === 2) return { offline: true };
      return res(200, { status: 'ACTIVE', goal: 'MAINTENANCE', bmi: 22, bmrKcalPerDay: 1400, tdeeKcalPerDay: 1900,
        energyMinKcalPerDay: 1800, energyMaxKcalPerDay: 2000, weeklyWeightChangeMinPercent: -0.25,
        weeklyWeightChangeMaxPercent: 0.25, guidance: 'Targets are planning estimates, not medical prescriptions or guaranteed outcomes.' });
    }
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  assert.equal(dashboard.data.planState, 'loading');
  assert.equal(dashboard.data.day.nutritionSource, 'NONE');
  assert.equal(dashboard.data.summaryReady, true);
  finishPlan(reject(404, 'PLAN_VERSION_NOT_FOUND')); await tick();
  assert.equal(dashboard.data.planState, 'empty');
  const nextRequest = env.requests.length;
  await dashboard.loadPlan();
  assert.equal(dashboard.data.planState, 'error');
  assert.match(dashboard.data.planError, /网络/);
  await dashboard.loadPlan();
  assert.equal(dashboard.data.planState, 'ready');
  assert.equal(dashboard.data.plan.goalLabel, '维持体重');
  assert.deepEqual(env.requests.slice(nextRequest).map(request => request.path), [activePlanPath, activePlanPath]);
  env.check();
});

test('weekly review generates once per tap, handles business errors and replay, and loads details by ID', async () => {
  let finishGeneration;
  let posts = 0, reads = 0;
  const { shiftDate, zonedToday } = require('../.test-build/nutrition/model.js');
  const today = zonedToday('Asia/Hong_Kong');
  const firstDate = shiftDate(today, -84);
  const env = mount(({ method, path, body }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if (path === reviewPath && method === 'POST') {
      if (++posts === 1) return reject(409, 'WEEKLY_REVIEW_PREREQUISITE_NOT_MET');
      if (posts === 2) return reject(400, 'INVALID_WEEKLY_REVIEW_REQUEST');
      if (posts === 3) return reject(400, 'VALIDATION_ERROR');
      if (posts === 4) return new Promise(resolve => {
        finishGeneration = () => resolve(res(201, { review: weeklyResult(body.windowEnd), replayed: false }));
      });
      return res(200, { review: weeklyResult(body.windowEnd), replayed: true });
    }
    if (path === `${reviewPath}/${ID}` && method === 'GET') {
      if (++reads === 1) return reject(404, 'WEEKLY_REVIEW_NOT_FOUND');
      return res(200, weeklyResult(firstDate));
    }
    if (path === `${reviewPath}/${OLD_REVIEW}` && method === 'GET') {
      reads++;
      return res(200, { ...weeklyResult('2026-01-07'), id: OLD_REVIEW });
    }
  });
  await env.page().login(); await tick();
  env.page().openReview(); await tick();
  const page = env.page();
  env.app.onShow();
  assert.equal(env.page(), page);
  assert.equal(page.route, review);
  assert.equal(page.data.windowEnd, today);
  assert.equal(page.data.firstDate, firstDate);
  page.changeDate(event(shiftDate(today, 1)));
  assert.equal(page.data.windowEnd, today);
  page.changeDate(event(shiftDate(today, -85)));
  assert.equal(page.data.windowEnd, today);
  assert.equal(posts, 0);
  page.changeDate(event(page.data.firstDate));
  await page.generate();
  assert.match(page.data.error, /档案.*生效方案/);
  await page.generate();
  assert.match(page.data.error, /日期.*重新选择/);
  await page.generate();
  assert.match(page.data.error, /日期.*重新选择/);
  const saving = page.generate(); await tick();
  assert.equal(page.data.pending, 'generate');
  page.changeDate(event(today));
  await page.generate();
  assert.equal(posts, 4);
  assert.equal(page.data.windowEnd, firstDate);
  finishGeneration(); await saving;
  assert.match(page.data.notice, /已生成/);
  assert.match(page.data.review.trendText, /不足 3 天/);
  await page.generate();
  assert.match(page.data.notice, /已读取已有复盘/);
  await page.showDetail();
  assert.match(page.data.error, /找不到.*重新生成/);
  await page.showDetail();
  assert.equal(page.data.review.id, ID);
  assert.equal(page.data.review.windowEnd, firstDate);
  assert.equal(page.data.error, '');
  env.show(`/${review}?reviewId=${OLD_REVIEW}`); await tick();
  assert.equal(env.page().data.review.windowEnd, '2026-01-07');
  assert.equal(posts, 5);
  assert.equal(reads, 3);
  env.check();
});

test('a saved review remains readable when the date picker cannot load profile data', async () => {
  let profileReads = 0;
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') {
      return ++profileReads === 2 ? reject(404, 'PROFILE_NOT_FOUND') : res(200, { timeZone: 'UTC' });
    }
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if (path === `${reviewPath}/${ID}`) return res(200, weeklyResult('2026-01-07'));
  });
  await env.page().login(); await tick();
  const page = env.show(`/${review}?reviewId=${ID}`); await tick();
  assert.match(page.data.datesError, /完善个人档案/);
  assert.equal(page.data.windowEnd, '');
  assert.equal(page.data.review.id, ID);
  await page.generate();
  assert.equal(env.requests.filter(r => r.method === 'POST' && r.path === reviewPath).length, 0);
  await page.loadDates();
  assert.equal(page.data.datesError, '');
  assert.equal(page.data.windowEnd, page.data.today);
  assert.equal(page.data.review.id, ID);
  assert.equal(env.requests.filter(r => r.path === `${reviewPath}/${ID}`).length, 1);
  env.check();
});

test('a review URL enforces sign-in and the profile gate before making business requests', async () => {
  const env = mount(({ path }) => path === `${auth}/login` ? res(200, tokens(true)) : undefined);
  env.show(`/${review}?reviewId=${ID}`);
  assert.equal(env.page().route, login);
  await env.page().login();
  assert.equal(env.page().route, profile);
  env.show(`/${review}?reviewId=${ID}`);
  assert.equal(env.page().route, profile);
  assert.deepEqual(env.requests.map(r => r.path), [`${auth}/login`]);
  env.check();
});

test('unloading the review on sign-out clears state and ignores a late detail response', async () => {
  let finishDetail;
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === `${auth}/logout`) return res(204);
    if (path === '/api/v1/profile') return res(200, { timeZone: 'UTC' });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if (path === `${reviewPath}/${ID}`) return new Promise(resolve => { finishDetail = resolve; });
  });
  await env.page().login(); await tick();
  const page = env.show(`/${review}?reviewId=${ID}`); await tick();
  assert.equal(page.data.pending, 'detail');
  await require('../.test-build/auth/runtime.js').session.logout();
  finishDetail(res(200, weeklyResult('2026-01-07'))); await tick();
  assert.equal(env.page().route, login);
  assert.equal(page.data.review, null);
  assert.equal(page.data.ready, false);
  assert.equal(page.data.error, '');
  env.check();
});

function weeklyResult(windowEnd) {
  const { shiftDate } = require('../.test-build/nutrition/model.js');
  return { id: ID, planVersionId: 'plan-version', versionNo: 1, policyVersion: 'DETERMINISTIC_WEEKLY_REVIEW_V1',
    windowStart: shiftDate(windowEnd, -6), windowEnd, weightObservationDays: 0, nutritionLoggedDays: 0,
    stepsObservedDays: 0, sleepObservedDays: 0, trainingDays: 0, averageWeightKg: null, weightTrendPercent: null,
    nutritionAdherencePercent: null, averageSteps: null, averageSleepMinutes: null, totalTrainingMinutes: 0,
    recommendation: 'INSUFFICIENT_DATA', proposedEnergyDeltaKcalPerDay: 0, reason: 'MINIMUM_COVERAGE_NOT_MET',
    createdAt: '2026-01-07T00:00:00Z',
    limitation: 'This deterministic review is a planning aid, not medical advice or a diagnosis. Proposed changes are not applied automatically.' };
}

test('profile form does not invent measurements; PUT then GET /me, retry only sync, route to homepage', async () => {
  let meAttempts = 0;
  const env = mount(({ method, path }) => {
    if (path === `${auth}/login`) return res(200, tokens(true));
    if (path === `${auth}/me`) return ++meAttempts === 1 ? { offline: true }
      : res(200, { ...identity, accountStatus: 'ACTIVE', profileInitializationRequired: false });
    if (path === '/api/v1/profile' && method === 'PUT') return res(200, {});
    if (path === '/api/v1/profile' && method === 'GET') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
  });
  await env.page().login();
  const form = env.page();
  assert.equal(form.route, profile);
  assert.equal(form.data.draft.heightCm, '');
  assert.equal(form.data.draft.currentWeightKg, '');
  assert.equal(form.data.draft.targetWeightKg, '');
  await form.submit();
  assert.equal(env.requests.length, 1);
  form.changeBirth(event('1992-06-07'));
  form.changeChoice(event('1', { field: 'sex' }));
  form.changeChoice(event('2', { field: 'activity' }));
  form.changeChoice(event('1', { field: 'zone' }));
  for (const [field, value] of Object.entries({ heightCm: '170', currentWeightKg: '73.25', targetWeightKg: '68' })) form.inputMeasure(event(value, { field }));
  await form.submit();
  assert.match(form.data.error, /重试同步/);
  assert.equal(form.data.saved, true);
  await form.submit();
  await tick();
  assert.equal(env.page().route, home);
  assert.equal(env.page().data.day.nutritionSource, 'NONE');
  assert.equal(env.page().data.timeZone, 'Asia/Hong_Kong');
  assert.deepEqual(env.requests.slice(1, 4).map(r => [r.method, r.path]), [['PUT', '/api/v1/profile'], ['GET', `${auth}/me`], ['GET', `${auth}/me`]]);
  assert.deepEqual(env.requests[1].body, { dateOfBirth: '1992-06-07', calculationSex:'FEMALE', heightCm:170,
    currentWeightKg:73.25, targetWeightKg:68, activityLevel:'LIGHT', timeZone:'Asia/Hong_Kong' });
  env.check();
});

test('home and meal editor search, create with lost-response replay, preserve snapshots, then delete back to NONE', async () => {
  let current, posted, postCount = 0;
  const env = mount(({ method, path, query, headers, body }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Shanghai' });
    if (path === '/api/v1/foods') {
      assert.deepEqual(query, { keyword: '牛奶', page: query.page, pageSize: '20' });
      return res(200, { items: query.page === '0' ? [milk] : [oats], page: Number(query.page), pageSize: 20, totalItems: 21 });
    }
    if (path === `/api/v1/foods/${FOOD_G}`) return res(200, oats);
    if (path === `/api/v1/foods/${FOOD_ML}`) return res(200, milk);
    const date = path.split('/')[5];
    if (method === 'GET' && path === dayPath(date)) return res(200, current ? recorded(date, current) : none(date));
    if (method === 'POST' && path === dayPath(date)) {
      assert.match(headers['Idempotency-Key'], /^mp-/);
      assert.equal(headers['If-Match'], undefined);
      assert.deepEqual(body.items, [{ foodId: FOOD_ML, amount: 120.5, unit: 'ML' }, { foodId: FOOD_G, amount: 13, unit: 'G' }]);
      if (++postCount === 1) {
        posted = { headers, body };
        current = snapshot(date, 1, [item(milk, ITEM_A, 120.5), item(oats, ITEM_B, 13)]);
        return { offline: true };
      }
      assert.deepEqual({ headers, body }, posted);
      return res(200, { mealId: ID, meal: current, replayed: true }, { ETag: '"1"' });
    }
    if (method === 'PUT' && path === `${dayPath(date)}/${ID}`) {
      assert.equal(headers['If-Match'], '"1"');
      assert.equal(headers['Idempotency-Key'], undefined);
      assert.deepEqual(body, { mealType:'BREAKFAST', localTime:'08:00:30', items:[{ itemId:ITEM_A, amount:140, unit:'ML' }] });
      current = snapshot(date, 2, [item(milk, ITEM_A, 140)]);
      return res(200, current, { ETag: '"2"' });
    }
    if (method === 'DELETE' && path === `${dayPath(date)}/${ID}`) {
      assert.equal(headers['If-Match'], '"2"');
      assert.equal(headers['Idempotency-Key'], undefined);
      current = undefined;
      return res(204);
    }
  });
  await env.page().login(); await tick();
  let dashboard = env.page();
  assert.equal(dashboard.route, home);
  assert.equal(dashboard.data.day.nutrition, null);
  dashboard.openMeal(event()); await tick();
  let editor = env.page();
  assert.equal(editor.route, meal);
  env.app.onShow();
  assert.equal(env.page(), editor);
  editor.inputKeyword(event('牛')); editor.inputKeyword(event('牛奶'));
  await sleep(325); await tick();
  assert.deepEqual(editor.data.search.items.map(x => x.id), [FOOD_ML]);
  editor.moreFoods(); await tick();
  assert.deepEqual(editor.data.search.items.map(x => x.id), [FOOD_ML, FOOD_G]);
  for (const [id, amount] of [[FOOD_ML, '120.5'], [FOOD_G, '13']]) {
    await editor.chooseFood(event('', { id }));
    assert.equal(editor.data.selected.fiberText, '未知');
    assert.equal(editor.data.selected.sodiumText, '0 mg');
    editor.inputAmount(event(amount)); editor.addFood();
  }
  const first = editor.save(); await editor.save(); await first;
  assert.equal(postCount, 1);
  assert.equal(editor.data.pending, true);
  assert.match(editor.data.error, /重试原提交/);
  editor.back(); await tick();
  dashboard = env.page(); dashboard.openMeal(event()); await tick();
  editor = env.page();
  assert.equal(editor.data.pending, true);
  await editor.save(); await tick();
  dashboard = env.page();
  assert.equal(dashboard.data.day.nutritionSource, 'MEALS');
  assert.equal(dashboard.data.meals[0].count, 2);
  dashboard.openMeal(event('', { id:ID })); await tick();
  editor = env.page();
  editor.inputRow(event('140', { key: editor.data.rows[0].key }));
  editor.removeRow(event('', { key: editor.data.rows[1].key }));
  await editor.save(); await tick();
  dashboard = env.page();
  assert.equal(dashboard.data.day.meals[0].version, 2);
  dashboard.openMeal(event('', { id:ID })); await tick();
  env.page().confirmDelete(); await tick();
  assert.equal(env.page().data.day.nutritionSource, 'NONE');
  assert.equal(env.page().data.day.nutrition, null);
  env.check();
});

test('412 reloads without silently rebasing an edit; 409 MANUAL reloads and prohibits an overwrite', async () => {
  let version = 1, source = 'MEALS', reads = 0, updates = 0;
  const env = mount(({ method, path, headers }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    const date = path.split('/')[5];
    if (method === 'GET' && path === dayPath(date)) {
      reads++;
      return res(200, source === 'MANUAL' ? manual(date) : recorded(date, snapshot(date, version, [item(milk, ITEM_A, 8 * version)])));
    }
    if (method === 'PUT' && path === `${dayPath(date)}/${ID}`) {
      updates++;
      if (updates === 1) {
        assert.equal(headers['If-Match'], '"1"');
        version = 2;
        return reject(412, 'MEAL_VERSION_CONFLICT');
      }
      assert.equal(headers['If-Match'], '"2"');
      source = 'MANUAL';
      return reject(409, 'MEAL_NUTRITION_SOURCE_CONFLICT');
    }
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  const { shiftDate } = require('../.test-build/nutrition/model.js');
  const previous = shiftDate(dashboard.data.today, -1);
  await dashboard.changeDate(event(previous));
  assert.equal(dashboard.data.date, previous);
  assert.equal(dashboard.data.firstDate, shiftDate(dashboard.data.today, -90));
  dashboard.openMeal(event('', { id:ID })); await tick();
  const editor = env.page();
  editor.inputRow(event('99', { key: editor.data.rows[0].key }));
  const readsBefore = reads;
  await editor.save();
  assert.equal(editor.data.blocked, true);
  assert.equal(editor.data.rows[0].amount, '99');
  assert.match(editor.data.notice, /版本 2/);
  assert.equal(reads, readsBefore + 1);
  await editor.save();
  assert.equal(updates, 1);
  await editor.loadLatest();
  assert.equal(editor.data.rows[0].amount, '16');
  await editor.save();
  assert.equal(editor.data.blocked, true);
  assert.match(editor.data.error, /全天汇总/);
  assert.equal(reads, readsBefore + 3);
  editor.back(); await tick();
  assert.equal(dashboard.data.day.nutritionSource, 'MANUAL');
  dashboard.openMeal(event());
  assert.equal(env.page().route, home);
  assert.equal(updates, 2);
  env.check();
});


test('retry after the profile lookup fails still loads the date selected by the user', async () => {
  let failProfile = false;
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return failProfile ? { offline: true } : res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  const { shiftDate } = require('../.test-build/nutrition/model.js');
  const selected = shiftDate(dashboard.data.today, -2);
  failProfile = true;
  await dashboard.changeDate(event(selected));
  assert.match(dashboard.data.error, /网络异常/);
  failProfile = false;
  await dashboard.retry();
  assert.equal(dashboard.data.date, selected);
  assert.equal(dashboard.data.day.localDate, selected);
  assert.deepEqual(env.requests.slice(-2).map(r => r.path).sort(), [summaryPath(selected), dayPath(selected)]);
  env.check();
});

const trainingPath = '/api/v1/tracking/training';
const trainingRecord = (body, id = ID) => ({ ...body, id, createdAt: '2026-08-14T10:00:00Z' });
const fillTraining = (editor, value = '45') => {
  editor.changeType(event('2'));
  editor.changeIntensity(event('3'));
  editor.inputDuration(event(value));
};

test('history and nutrition coexist; date races and retry keep the newest user selection and server order', async () => {
  let release, slowDate, failedDate, failMeals = false;
  const slow = new Promise(resolve => { release = resolve; });
  const sessions = date => [trainingRecord({ localDate: date, trainingType: 'CARDIO', durationMinutes: 45, intensity: 'HIGH' }, ITEM_B),
    { ...trainingRecord({ localDate: date, trainingType: 'MOBILITY', durationMinutes: 20, intensity: 'LOW' }, ITEM_A), createdAt: '2026-08-14T10:20:00Z' }];
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return failMeals ? { offline: true } : res(200, manual(path.split('/').at(-2)));
    const date = summaryDate(path);
    if (date === slowDate) return slow;
    if (date === failedDate) return { offline: true };
    if (date) return res(200, summary(date, sessions(date), 65));
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  const { shiftDate } = require('../.test-build/nutrition/model.js');
  slowDate = shiftDate(dashboard.data.today, -1);
  const selected = shiftDate(dashboard.data.today, -2);
  failedDate = selected;
  const obsolete = dashboard.changeDate(event(slowDate));
  await tick();
  await dashboard.changeDate(event(selected));
  assert.equal(dashboard.data.date, selected);
  assert.match(dashboard.data.summaryError, /网络异常/);
  assert.equal(dashboard.data.day.nutritionSource, 'MANUAL');
  failedDate = undefined;
  failMeals = true;
  await dashboard.retry();
  assert.equal(dashboard.data.trainingMinutes, 65);
  assert.match(dashboard.data.error, /网络异常/);
  assert.deepEqual(dashboard.data.trainingRows, [
    { id: ITEM_B, title: '有氧', durationMinutes: 45, intensity: '高' },
    { id: ITEM_A, title: '柔韧/灵活性', durationMinutes: 20, intensity: '低' },
  ]);
  release(res(200, summary(slowDate)));
  await obsolete;
  assert.equal(dashboard.data.date, selected);
  assert.equal(dashboard.data.trainingMinutes, 65);
  assert.equal(env.requests.filter(r => r.path === summaryPath(selected)).length, 2);
  env.check();
});

test('training saves via Bearer POST, locks a lost intent across reopen, then allows another record on a MANUAL nutrition day', async () => {
  const saved = [], writes = [];
  const env = mount(request => {
    const { path, body } = request;
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, manual(path.split('/').at(-2)));
    if (summaryDate(path)) return res(200, summary(summaryDate(path), saved, saved.reduce((sum, s) => sum + s.durationMinutes, 0)));
    if (path === trainingPath) {
      writes.push(request);
      const prior = writes.length === 2;
      if (!prior) saved.push(trainingRecord(body, writes.length === 1 ? ITEM_A : ITEM_B));
      if (writes.length === 1) return { offline: true };
      return res(prior ? 200 : 201, { record: saved.at(-1), replayed: prior });
    }
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  await dashboard.changeDate(event(dashboard.data.firstDate));
  const selected = dashboard.data.date;
  dashboard.openTraining(); await tick();
  let editor = env.page();
  assert.equal(editor.route, training);
  assert.equal(editor.data.date, selected);
  fillTraining(editor, '1.5');
  await editor.save();
  assert.match(editor.data.error, /正整数/);
  fillTraining(editor);
  editor.changeDate(event('2099-01-01'));
  await editor.save();
  assert.equal(writes.length, 0);
  editor.changeDate(event(selected));
  await Promise.all([editor.save(), editor.save()]);
  assert.equal(writes.length, 1);
  assert.equal(editor.data.pending, true);
  assert.match(editor.data.error, /未确认/);
  assert.equal(writes[0].method, 'POST');
  assert.deepEqual(writes[0].body, { localDate: selected, trainingType: 'CARDIO', durationMinutes: 45, intensity: 'HIGH' });
  assert.ok(Buffer.byteLength(writes[0].headers['Idempotency-Key'], 'utf8') >= 1);
  assert.ok(Buffer.byteLength(writes[0].headers['Idempotency-Key'], 'utf8') <= 128);
  assert.equal(writes[0].headers['If-Match'], undefined);
  editor.back(); await tick();
  dashboard.openTraining(); await tick();
  editor = env.page();
  assert.equal(editor.data.pending, true);
  assert.equal(editor.data.durationMinutes, '45');
  fillTraining(editor, '90');
  editor.changeDate(event(dashboard.data.today));
  await editor.save(); await tick();
  assert.deepEqual(writes[1], writes[0]);
  assert.equal(env.page(), dashboard);
  assert.equal(dashboard.data.date, selected);
  assert.equal(dashboard.data.trainingMinutes, 45);
  assert.equal(dashboard.data.day.nutritionSource, 'MANUAL');
  dashboard.openTraining(); await tick();
  editor = env.page();
  fillTraining(editor, '15');
  await editor.save(); await tick();
  assert.notEqual(writes[2].headers['Idempotency-Key'], writes[0].headers['Idempotency-Key']);
  assert.equal(dashboard.data.trainingMinutes, 60);
  assert.deepEqual(dashboard.data.trainingRows.map(row => row.id), [ITEM_A, ITEM_B]);
  env.check();
});

test('training retains the original write after an invalid success receipt or 5xx, but 400 and conflict release it', async () => {
  const writes = [];
  const env = mount(request => {
    const { path } = request;
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if (path === trainingPath) {
      const replies = [res(201, {}), reject(503, 'UNAVAILABLE'), reject(409, 'TRACKING_IDEMPOTENCY_CONFLICT'), reject(400, 'VALIDATION_ERROR')];
      writes.push(request);
      return replies[writes.length - 1] ?? res(201, { record: trainingRecord(request.body), replayed: false });
    }
  });
  await env.page().login(); await tick();
  env.page().openTraining(); await tick();
  let editor = env.page();
  fillTraining(editor);
  await editor.save();
  assert.equal(editor.data.pending, true);
  await editor.save();
  assert.equal(editor.data.pending, true);
  editor.back(); await tick();
  env.page().openTraining(); await tick();
  editor = env.page();
  assert.equal(editor.data.today, '');
  await editor.save();
  assert.equal(editor.data.pending, false);
  assert.ok(editor.data.today);
  assert.match(editor.data.error, /冲突/);
  assert.deepEqual(writes[1], writes[0]);
  assert.deepEqual(writes[2], writes[0]);
  fillTraining(editor, '12');
  await editor.save();
  assert.equal(editor.data.pending, false);
  assert.match(editor.data.error, /核对/);
  await editor.save(); await tick();
  assert.equal(new Set(writes.map(r => r.headers['Idempotency-Key'])).size, 3);
  env.check();
});

test('training deep links enforce sign-in and profile; a server PROFILE_REQUIRED invalidates the stale route state', async () => {
  let required = true;
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, tokens(required));
    if (path === `${auth}/logout`) return res(204);
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if (path === trainingPath) return reject(409, 'PROFILE_REQUIRED');
  });
  env.show(`/${training}`, true);
  assert.equal(env.page().route, login);
  assert.equal(env.requests.length, 0);
  await env.page().login();
  env.show(`/${training}`, true);
  assert.equal(env.page().route, profile);
  assert.equal(env.requests.length, 1);
  env.page().logout();
  required = false;
  await env.page().login(); await tick();
  env.page().openTraining(); await tick();
  const editor = env.page();
  fillTraining(editor);
  await editor.save();
  assert.equal(env.page().route, profile);
  assert.equal(editor.data.ready, false);
  assert.equal(editor.data.durationMinutes, '');
  env.check();
});

test('logout synchronously scrubs hidden history and editor draft; late writes and old keys cannot cross accounts', async () => {
  let release, account = 0, postCount = 0;
  const accessB = 'second-test-access';
  const inFlight = new Promise(resolve => { release = resolve; });
  const env = mount(({ path, body }) => {
    if (path === `${auth}/login`) return res(200, ++account === 1 ? tokens(false)
      : { ...tokens(false), userId: 'test-user-2', accessToken: accessB });
    if (path === `${auth}/logout`) return res(204);
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, account === 1 ? manual(path.split('/').at(-2)) : none(path.split('/').at(-2)));
    const date = summaryDate(path);
    if (date) return res(200, account === 1 ? summary(date, [trainingRecord({ localDate: date, trainingType: 'SPORT', durationMinutes: 23, intensity: 'LOW' })], 23) : summary(date));
    if (path === trainingPath) return ++postCount === 1 ? { offline: true }
      : postCount === 2 ? inFlight : res(201, { record: trainingRecord(body), replayed: false });
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  await dashboard.changeDate(event(dashboard.data.firstDate));
  dashboard.openTraining(); await tick();
  const editor = env.page();
  fillTraining(editor);
  await editor.save();
  const retry = editor.save();
  await tick();
  const { session } = require('../.test-build/auth/runtime.js');
  void session.logout();
  assert.equal(dashboard.data.day, null);
  assert.equal(dashboard.data.date, '');
  assert.deepEqual(dashboard.data.trainingRows, []);
  assert.equal(editor.data.durationMinutes, '');
  assert.equal(editor.data.pending, false);
  await env.page().login(); await tick();
  const next = env.page();
  assert.equal(next.data.date, next.data.today);
  assert.equal(next.data.trainingMinutes, 0);
  await next.changeDate(event(next.data.firstDate));
  next.openTraining(); await tick();
  const newEditor = env.page();
  assert.equal(newEditor.data.pending, false);
  assert.equal(newEditor.data.durationMinutes, '');
  release({ offline: true });
  await retry;
  assert.equal(editor.data.error, '');
  assert.equal(env.page(), newEditor);
  fillTraining(newEditor, '60');
  await newEditor.save(); await tick();
  const writes = env.requests.filter(r => r.path === trainingPath);
  assert.equal(writes.length, 3);
  assert.equal(writes[2].headers.Authorization, `Bearer ${accessB}`);
  assert.notEqual(writes[2].headers['Idempotency-Key'], writes[0].headers['Idempotency-Key']);
  env.check(['test-only-access', accessB]);
});

const metricsPath = '/api/v1/tracking/daily-metrics';
const manualPath = '/api/v1/tracking/nutrition';
const metricDay = (date, metric) => ({ ...summary(date), metric: metric ? { id: ID, localDate: date, ...metric } : null });
const openDaily = (dashboard, kind) => dashboard.openDaily(event(undefined, { kind }));
const enterDaily = (editor, values) => Object.entries(values).forEach(([field, value]) => editor.inputValue(event(value, { field })));
const receipt = (body, replayed = false) => res(replayed ? 200 : 201, { record: { id: ID, ...body }, replayed });
const manualValues = { energyKcal: '2000', proteinG: '100.125', carbohydrateG: '200', fatG: '60' };
const assertKey = request => {
  assert.equal(request.method, 'POST');
  const length = Buffer.byteLength(request.headers['Idempotency-Key'], 'utf8');
  assert.ok(length >= 1 && length <= 128);
  assert.equal(request.headers['If-Match'], undefined);
};

test('metrics keeps zero and omits blanks; lost write is replayed on a now occupied date, displayed with nutrition and blocked for a new create', async () => {
  let saved;
  const writes = [];
  const env = mount(request => {
    const { path, body } = request;
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, manual(path.split('/').at(-2)));
    const date = summaryDate(path);
    if (date) return res(200, metricDay(date, saved?.localDate === date ? saved : null));
    if (path === metricsPath) {
      writes.push(request);
      if (writes.length === 1) { saved = { ...body, weightKg: 72.36 }; return { offline: true }; }
      return receipt(saved, true);
    }
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  const date = dashboard.data.firstDate;
  await dashboard.changeDate(event(date));
  openDaily(dashboard, 'metrics'); await tick();
  let editor = env.page();
  assert.equal(editor.route, daily);
  await editor.save();
  assert.match(editor.data.error, /至少/);
  enterDaily(editor, { steps: '0', weightKg: '72.355', sleepMinutes: '0', sleepQuality: '4', activityMinutes: '' });
  await editor.save();
  assert.equal(editor.data.pending, true);
  assertKey(writes[0]);
  assert.deepEqual(writes[0].body, { localDate: date, weightKg: 72.355, steps: 0, sleepMinutes: 0, sleepQuality: 4 });
  editor.back(); await tick();
  assert.equal(dashboard.data.metricsPending, true);
  assert.deepEqual(dashboard.data.metricRows.map(row => [row.key, row.value]), [['weightKg', 72.36], ['steps', 0], ['sleepMinutes', 0], ['sleepQuality', 4]]);
  openDaily(dashboard, 'metrics'); await tick();
  editor = env.page();
  enterDaily(editor, { steps: '100' });
  await editor.save(); await tick();
  assert.deepEqual(writes[1], writes[0]);
  assert.equal(env.page(), dashboard);
  assert.equal(dashboard.data.date, date);
  assert.equal(dashboard.data.metricsPending, false);
  assert.equal(dashboard.data.day.nutritionSource, 'MANUAL');
  openDaily(dashboard, 'metrics');
  assert.equal(env.page(), dashboard);
  env.check();
});

test('manual 408 and 5xx retry the same nutrition intent; after MANUAL only history remains, and MEALS also blocks new manual entry', async () => {
  let saved;
  const writes = [];
  const env = mount(request => {
    const { path, body } = request;
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) {
      const date = path.split('/').at(-2);
      return res(200, !saved ? none(date) : date === saved.localDate ? { ...manual(date), nutrition: saved } : recorded(date, snapshot(date, 1, [])));
    }
    if (path === manualPath) {
      writes.push(request);
      if (writes.length === 1) return reject(408, 'HTTP_ERROR');
      if (writes.length === 2) { saved = { ...body, proteinG: 100.1 }; return reject(503, 'UNAVAILABLE'); }
      return receipt(saved, true);
    }
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  const date = dashboard.data.firstDate;
  openDaily(dashboard, 'manual'); await tick();
  const editor = env.page();
  await editor.changeDate(event(date));
  enterDaily(editor, manualValues);
  await editor.save();
  assert.equal(editor.data.pending, true);
  await editor.save();
  assert.equal(editor.data.pending, true);
  await editor.save(); await tick();
  assertKey(writes[0]);
  assert.deepEqual(writes[0].body, { localDate: date, energyKcal: 2000, proteinG: 100.125, carbohydrateG: 200, fatG: 60 });
  assert.deepEqual(writes[1], writes[0]);
  assert.deepEqual(writes[2], writes[0]);
  assert.equal(dashboard.data.date, date);
  assert.equal(dashboard.data.day.nutritionSource, 'MANUAL');
  assert.equal(dashboard.data.day.nutrition.proteinG, 100.1);
  openDaily(dashboard, 'manual');
  dashboard.openMeal(event());
  assert.equal(env.page(), dashboard);
  await dashboard.goToday();
  assert.equal(dashboard.data.day.nutritionSource, 'MEALS');
  openDaily(dashboard, 'manual');
  assert.equal(env.page(), dashboard);
  env.check();
});

for (const [kind, writePath, values] of [['metrics', metricsPath, { activityMinutes: '5' }], ['manual', manualPath, manualValues]]) {
  test(`${kind}: a 400 discards the key; date conflict refreshes the affected day, shows the conflict and prevents repeating it`, async () => {
    let conflictDate;
    const writes = [];
    const env = mount(request => {
      const { path, body } = request;
      if (path === `${auth}/login`) return res(200, tokens(false));
      if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
      if (path.endsWith('/meals')) {
        const date = path.split('/').at(-2);
        return res(200, kind === 'manual' && date === conflictDate ? recorded(date, snapshot(date, 1, [])) : none(date));
      }
      const date = summaryDate(path);
      if (date) return res(200, metricDay(date, kind === 'metrics' && date === conflictDate ? { activityMinutes: 20 } : null));
      if (path === writePath) {
        writes.push(request);
        if (writes.length === 1) return reject(400, 'VALIDATION_ERROR');
        conflictDate = body.localDate;
        return reject(409, 'TRACKING_DATE_CONFLICT');
      }
    });
    await env.page().login(); await tick();
    const dashboard = env.page();
    openDaily(dashboard, kind); await tick();
    const editor = env.page();
    const chosen = dashboard.data.firstDate;
    await editor.changeDate(event(chosen));
    enterDaily(editor, values);
    await editor.save();
    assert.equal(editor.data.pending, false);
    assert.match(editor.data.error, /核对/);
    await editor.save(); await tick();
    assert.equal(env.page(), dashboard);
    assert.equal(dashboard.data.date, chosen);
    assert.equal(dashboard.data.noticeError, true);
    assert.match(dashboard.data.notice, kind === 'metrics' ? /已有身体指标/ : /已有营养记录.*不可重复录入或覆盖/);
    if (kind === 'metrics') assert.equal(dashboard.data.metricRows[0].value, 20);
    else assert.equal(dashboard.data.day.nutritionSource, 'MEALS');
    assert.notEqual(writes[1].headers['Idempotency-Key'], writes[0].headers['Idempotency-Key']);
    openDaily(dashboard, kind);
    assert.equal(env.page(), dashboard);
    env.check();
  });
}

test('daily deep links enforce auth/profile; logout clears both pending kinds and open drafts before another user signs in', async () => {
  let account = 0;
  const writes = [];
  const env = mount(request => {
    const { path } = request;
    if (path === `${auth}/login`) {
      account++;
      return res(200, account < 3 ? tokens(account === 1) : { ...tokens(false), userId: 'second-user', accessToken: 'second-access' });
    }
    if (path === `${auth}/logout`) return res(204);
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if ([manualPath, metricsPath].includes(path)) { writes.push(request); return { offline: true }; }
  });
  env.show(`/${daily}?kind=manual`, true);
  assert.equal(env.page().route, login);
  await env.page().login();
  env.show(`/${daily}?kind=metrics`, true);
  assert.equal(env.page().route, profile);
  env.page().logout();
  await env.page().login(); await tick();
  const dashboard = env.page();
  openDaily(dashboard, 'manual'); await tick();
  const manualEditor = env.page();
  enterDaily(manualEditor, manualValues);
  await manualEditor.save();
  manualEditor.back(); await tick();
  openDaily(dashboard, 'metrics'); await tick();
  const metricsEditor = env.page();
  enterDaily(metricsEditor, { weightKg: '70' });
  await metricsEditor.save();
  const { session } = require('../.test-build/auth/runtime.js');
  void session.logout();
  assert.deepEqual(metricsEditor.data.draft, {});
  assert.equal(metricsEditor.data.pending, false);
  assert.equal(dashboard.data.manualPending, false);
  await env.page().login(); await tick();
  const next = env.page();
  assert.equal(next.data.manualPending, false);
  assert.equal(next.data.metricsPending, false);
  openDaily(next, 'metrics'); await tick();
  const fresh = env.page();
  assert.deepEqual(fresh.data.draft, {});
  enterDaily(fresh, { weightKg: '70' });
  await fresh.save();
  assert.notEqual(writes[2].headers['Idempotency-Key'], writes[1].headers['Idempotency-Key']);
  assert.equal(writes[2].headers.Authorization, 'Bearer second-access');
  env.check(['test-only-access', 'second-access']);
});

test('manual editor rejects occupied or out-of-window dates and does not let a stale eligibility response unlock them', async () => {
  let release, slowDate, blockedDate, retryDate, fail = true;
  const old = new Promise(resolve => { release = resolve; });
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) {
      const date = path.split('/').at(-2);
      if (date === slowDate) return old;
      if (date === blockedDate) return res(200, recorded(date, snapshot(date, 1, [])));
      if (date === retryDate && fail) return { offline: true };
      return res(200, none(date));
    }
  });
  await env.page().login(); await tick();
  const dashboard = env.page();
  const { shiftDate } = require('../.test-build/nutrition/model.js');
  openDaily(dashboard, 'manual'); await tick();
  const editor = env.page();
  slowDate = shiftDate(editor.data.today, -1);
  blockedDate = shiftDate(editor.data.today, -2);
  retryDate = shiftDate(editor.data.today, -3);
  const stale = editor.changeDate(event(slowDate));
  await tick();
  await editor.changeDate(event(blockedDate));
  assert.match(editor.data.blocked, /已有营养记录/);
  release(res(200, none(slowDate)));
  await stale;
  assert.equal(editor.data.date, blockedDate);
  assert.equal(editor.data.dateAvailable, false);
  await editor.save();
  await editor.changeDate(event('2099-01-01'));
  assert.match(editor.data.error, /记录范围/);
  assert.equal(editor.data.dateAvailable, false);
  await editor.changeDate(event(retryDate));
  assert.match(editor.data.error, /网络异常/);
  fail = false;
  await editor.loadDates();
  assert.equal(editor.data.date, retryDate);
  assert.equal(editor.data.dateAvailable, true);
  assert.equal(env.requests.filter(r => r.method === 'POST' && r.path === manualPath).length, 0);
  env.check();
});

const existingProfile = { userId: USER, dateOfBirth: '1990-06-07', calculationSex: 'MALE', heightCm: 180,
  currentWeightKg: 72.5, targetWeightKg: 71, activityLevel: 'LIGHT', timeZone: 'America/Los_Angeles' };
const screenings = '/api/v1/profile/screenings';
const currentScreening = `${screenings}/current`;
const serverResult = (version, status = 'PROFESSIONAL_REVIEW') => ({ id: `screen-${version}`, version, status,
  automaticPlanningAllowed: false, reasonCodes: ['MEDICAL_REVIEW'], guidance: 'Server guidance.', createdAt: '2026-11-29T00:00:00Z' });

test('home opens existing profile, preserves an extra IANA zone, and refreshes tracking and the plan after PUT and /me', async () => {
  const OriginalDate = global.Date;
  global.Date = class extends OriginalDate {
    constructor(...args) { super(...(args.length ? args : ['2026-11-29T02:00:00Z'])); }
  };
  try {
    let stored = existingProfile, syncs = 0;
    const env = mount(({ method, path, body }) => {
      if (path === `${auth}/login`) return res(200, tokens(false));
      if (path === `${auth}/me`) return ++syncs === 1 ? { offline: true } : res(200, { ...identity, accountStatus: 'ACTIVE', profileInitializationRequired: false });
      if (path === '/api/v1/profile' && method === 'GET') return res(200, stored);
      if (path === '/api/v1/profile' && method === 'PUT') { stored = { userId: USER, ...body }; return res(200, stored); }
      if (path === currentScreening) return res(200, serverResult(2));
      if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    });
    await env.page().login();
    await tick();
    const homepage = env.page();
    assert.equal(homepage.data.today, '2026-11-28');
    homepage.changeDate(event('2026-08-30'));
    await tick();
    assert.equal(homepage.data.date, '2026-08-30');
    homepage.openProfile();
    await tick();
    const form = env.page();
    assert.equal(form.route, profile);
    assert.equal(form.data.draft.currentWeightKg, '72.5');
    assert.equal(form.data.zones[form.data.zoneIndex], 'America/Los_Angeles');
    assert.equal(form.data.screening.version, 2);
    form.changeChoice(event('0', { field: 'zone' }));
    await form.submit();
    assert.match(form.data.error, /重试同步/);
    await form.submit();
    assert.equal(env.page(), form);
    assert.match(form.data.notice, /已保存/);
    const { userId, ...expectedBody } = { ...existingProfile, timeZone: 'Asia/Shanghai' };
    assert.deepEqual(env.requests.filter(r => r.method === 'PUT').map(r => r.body), [expectedBody]);
    assert.equal(syncs, 2);
    const last = env.requests.length;
    wx.navigateBack();
    await tick();
    assert.equal(env.page(), homepage);
    assert.equal(homepage.data.timeZone, 'Asia/Shanghai');
    assert.equal(homepage.data.today, '2026-11-29');
    assert.equal(homepage.data.firstDate, '2026-08-31');
    assert.equal(homepage.data.date, '2026-11-29');
    assert.deepEqual(env.requests.slice(last).map(r => r.path), ['/api/v1/profile', activePlanPath, dayPath('2026-11-29'), summaryPath('2026-11-29')]);
    env.check();
  } finally { global.Date = OriginalDate; }
});

test('screening distinguishes read failure from no result and only submits explicit answers once per attempt', async () => {
  let latest, reads = 0, posts = 0;
  const env = mount(({ path, method, body }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, existingProfile);
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if (path === currentScreening) return ++reads === 1 ? { offline: true } : latest ? res(200, latest) : reject(404, 'PROFILE_NOT_FOUND');
    if (path === screenings && method === 'POST') {
      assert.deepEqual(body, { pregnantOrBreastfeeding: false, eatingDisorderHistory: false, medicalGuidanceRequired: false,
        weightAffectingMedication: false, concerningSymptoms: false });
      posts++;
      latest = serverResult(posts, posts === 1 ? 'INELIGIBLE' : 'PROFESSIONAL_REVIEW');
      return posts < 3 ? res(201, latest) : { offline: true };
    }
  });
  await env.page().login();
  env.page().openProfile();
  await tick();
  const form = env.page();
  assert.match(form.data.screeningReadError, /网络/);
  assert.equal(form.data.screening, null);
  await form.loadScreening();
  assert.equal(form.data.screeningReadError, '');
  assert.equal(form.data.screening, null);
  await form.submitScreening();
  assert.equal(posts, 0);
  function answerAll() {
    for (const key of ['pregnantOrBreastfeeding', 'eatingDisorderHistory', 'medicalGuidanceRequired', 'weightAffectingMedication', 'concerningSymptoms']) {
      form.changeAnswer(event('no', { key }));
    }
  }
  answerAll();
  await Promise.all([form.submitScreening(), form.submitScreening()]);
  assert.equal(posts, 1);
  assert.equal(form.data.screening.version, 1);
  assert.match(form.data.screeningNotice, /已提交/);
  assert.match(form.data.screening.statusLabel, /不适用/);
  assert.equal(form.data.screening.automaticPlanningAllowed, false);
  assert.equal(form.data.screening.guidance, 'Server guidance.');
  assert.deepEqual(form.data.screening.reasons, ['需要医疗专业指导']);
  assert.deepEqual(form.data.answers, {});
  answerAll();
  await form.submitScreening();
  assert.equal(form.data.screening.version, 2);
  assert.match(form.data.screening.statusLabel, /专业评估/);
  answerAll();
  await form.submitScreening();
  assert.match(form.data.screeningWriteError, /刷新/);
  await form.submitScreening();
  assert.equal(posts, 3);
  await form.loadScreening();
  assert.equal(form.data.screening.version, 3);
  assert.deepEqual(form.data.answers, {});
  assert.equal(form.data.screeningWriteError, '');
  env.check();
});

test('profile and screening never restore another account’s data from a late response', async () => {
  const accessB = 'second-test-access';
  let account = 0, release;
  const delayed = new Promise(resolve => { release = resolve; });
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, ++account === 1 ? tokens(false)
      : { ...tokens(false), userId: 'test-user-2', accessToken: accessB });
    if (path === `${auth}/logout`) return res(204);
    if (path === '/api/v1/profile') return res(200, account === 1 ? existingProfile
      : { ...existingProfile, userId: 'test-user-2', heightCm: 155 });
    if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
    if (path === currentScreening) return account === 1 ? delayed : reject(404, 'PROFILE_NOT_FOUND');
  });
  await env.page().login();
  env.page().openProfile();
  await tick();
  const original = env.page();
  assert.equal(original.data.draft.heightCm, '180');
  assert.equal(original.data.screeningLoading, true);
  original.logout();
  assert.equal(env.page().route, login);
  assert.equal(original.data.draft.heightCm, '');
  await env.page().login();
  env.page().openProfile();
  await tick();
  const next = env.page();
  assert.equal(next.data.draft.heightCm, '155');
  release(res(200, serverResult(9)));
  await tick();
  assert.equal(original.data.ready, false);
  assert.equal(original.data.screening, null);
  assert.equal(next.data.screening, null);
  env.check(['test-only-access', accessB]);
});

const planId = '88888888-0000-4000-8000-000000000001';
const versionId = '88888888-0000-4000-8000-000000000002';
const draftPath = '/api/v1/plans/drafts';
const versionPath = `/api/v1/plans/${planId}/versions/${versionId}`;
const planModel = (status, goal = 'GAIN') => ({ id: versionId, planId, versionNo: 1, status, goal,
  bmi: 21.7, bmrKcalPerDay: 1307, tdeeKcalPerDay: 1943, energyMinKcalPerDay: 2031, energyMaxKcalPerDay: 2186,
  weeklyWeightChangeMinPercent: 0.12, weeklyWeightChangeMaxPercent: 0.37,
  guidance: 'Targets are planning estimates, not medical prescriptions or guaranteed outcomes.' });
function planFixture(request) {
  const { path } = request;
  if (path === `${auth}/login`) return res(200, tokens(false));
  if (path === `${auth}/logout`) return res(204);
  if (path === '/api/v1/profile') return res(200, { timeZone: 'UTC' });
  if (path.endsWith('/meals')) return res(200, none(path.split('/').at(-2)));
}

test('home opens the plan editor, then separate server transitions activate a plan and refresh home and weekly review', async () => {
  let active = false;
  const env = mount(request => {
    const { path } = request;
    if (path === draftPath) return res(201, planModel('DRAFT'));
    if (path === `${versionPath}/validation`) return res(200, planModel('VALIDATED'));
    if (path === `${versionPath}/confirmation`) return res(200, planModel('CONFIRMED'));
    if (path === `${versionPath}/activation`) { active = true; return res(200, planModel('ACTIVE')); }
    if (path === activePlanPath && active) return res(200, planModel('ACTIVE'));
    if (path === reviewPath) return res(201, { review: weeklyResult(request.body.windowEnd), replayed: false });
    return planFixture(request);
  });
  await env.page().login(); await tick();
  const homePage = env.page();
  assert.equal(homePage.data.planState, 'empty');
  const savedDate = homePage.data.firstDate;
  homePage.changeDate(event(savedDate)); await tick();
  assert.equal(homePage.data.date, savedDate);
  homePage.openPlan();
  const page = env.page();
  assert.equal(page.route, plan);
  page.chooseGoal(event('', { goal: 'GAIN' }));
  await page.advance();
  assert.equal(page.data.version.status, 'DRAFT');
  assert.equal(page.data.version.energyMinKcalPerDay, 2031);
  assert.equal(page.data.version.weeklyWeightChangeMaxPercent, 0.37);
  assert.match(page.data.version.guidance, /非医疗处方.*不保证实际结果/);
  await page.advance(); assert.equal(page.data.version.status, 'VALIDATED');
  await page.advance(); assert.equal(page.data.version.status, 'CONFIRMED');
  await page.advance(); await tick();
  assert.equal(env.page().route, home);
  assert.equal(env.page().data.planState, 'ready');
  assert.equal(env.page().data.plan.goalLabel, '增重');
  assert.equal(env.page(), homePage);
  assert.equal(env.page().data.date, savedDate);
  assert.equal(env.page().data.day.localDate, savedDate);
  env.page().openReview(); await tick();
  await env.page().generate();
  assert.equal(env.page().data.review.id, ID);
  const writes = env.requests.filter(r => r.method === 'POST' && r.path.startsWith('/api/v1/plans/'));
  assert.deepEqual(writes.map(r => [r.path, r.body]), [[draftPath, { goal: 'GAIN' }],
    [`${versionPath}/validation`, undefined], [`${versionPath}/confirmation`, undefined], [`${versionPath}/activation`, undefined]]);
  assert.match(writes[0].headers['Idempotency-Key'], /^mp-plan-draft-/);
  assert.equal(writes[1].headers['Idempotency-Key'], undefined);
  assert.equal(writes[2].headers['Idempotency-Key'], undefined);
  assert.match(writes[3].headers['Idempotency-Key'], /^mp-plan-activation-/);
  env.check();
});

test('plan retries reuse draft and activation keys, join duplicate taps and reconcile guarded writes by GET', async () => {
  let release, drafts = 0, activations = 0, reads = 0, validations = 0, confirmations = 0;
  let status;
  const env = mount(request => {
    const { path } = request;
    if (path === draftPath) {
      if (++drafts === 1) return new Promise(resolve => { release = () => resolve({ offline: true }); });
      return res(201, planModel('DRAFT', 'LOSS'));
    }
    if (path === `${versionPath}/validation`) {
      validations++; status = 'VALIDATED'; return { offline: true };
    }
    if (path === `${versionPath}/confirmation`) {
      confirmations++; status = 'CONFIRMED'; return reject(409, 'INVALID_PLAN_TRANSITION');
    }
    if (path === versionPath) { reads++; return res(200, planModel(status, 'LOSS')); }
    if (path === `${versionPath}/activation`) {
      if (++activations === 1) return { offline: true };
      return res(200, planModel('ACTIVE', 'LOSS'));
    }
    if (path === activePlanPath && activations === 2) return res(200, planModel('ACTIVE', 'LOSS'));
    return planFixture(request);
  });
  await env.page().login(); await tick(); env.page().openPlan();
  const page = env.page();
  const inflight = page.advance(); await tick(); await page.advance();
  assert.equal(drafts, 1); release(); await inflight;
  page.chooseGoal(event('', { goal: 'GAIN' })); assert.equal(page.data.goal, 'LOSS');
  await page.advance(); assert.equal(page.data.version.status, 'DRAFT');
  await page.advance();
  if (page.data.version.status === 'DRAFT') await page.advance();
  assert.equal(page.data.version.status, 'VALIDATED');
  await page.advance();
  if (page.data.version.status === 'VALIDATED') await page.advance();
  assert.equal(page.data.version.status, 'CONFIRMED');
  await page.advance(); await page.advance(); await tick();
  assert.equal(env.page().data.planState, 'ready');
  assert.deepEqual([drafts, activations, reads, validations, confirmations], [2, 2, 2, 1, 1]);
  for (const path of [draftPath, `${versionPath}/activation`]) {
    const attempts = env.requests.filter(r => r.path === path);
    assert.ok(attempts[0].headers['Idempotency-Key']);
    assert.deepEqual(attempts[0], attempts[1]);
  }
  env.check();
});

test('weekly review offers the plan editor after the server reports a prerequisite; plan errors explain missing profile, screening and HBTI', async () => {
  const reasons = ['PROFILE_REQUIRED', 'SCREENING_REQUIRED', 'ASSESSMENT_REQUIRED', 'PROFESSIONAL_REVIEW_REQUIRED', 'NOT_ELIGIBLE'];
  const env = mount(request => {
    if (request.path === reviewPath) return reject(409, 'WEEKLY_REVIEW_PREREQUISITE_NOT_MET');
    if (request.path === draftPath) return res(409, { error: { code: 'PLANNING_PREREQUISITE_NOT_MET', message: 'internal message',
      details: { reason: reasons.shift() } } });
    return planFixture(request);
  });
  await env.page().login(); await tick(); env.page().openReview(); await tick();
  await env.page().generate();
  assert.equal(env.page().data.offerPlan, true);
  env.page().openPlan();
  const page = env.page();
  assert.equal(page.route, plan);
  for (const [reason, profile] of [[/个人档案/, true], [/健康筛查/, true], [/HBTI/, false], [/咨询.*专业/, false], [/不支持.*自动/, false]]) {
    await page.advance();
    assert.equal(page.data.version, null);
    assert.equal(page.data.offerProfile, profile);
    assert.match(page.data.error, reason);
    assert.doesNotMatch(page.data.error, /internal message/);
  }
  assert.equal(env.requests.filter(r => r.path.startsWith(versionPath)).length, 0);
  env.check();
});

test('a stale version cannot advance and requires an explicit new draft', async () => {
  let drafts = 0, validations = 0;
  const env = mount(request => {
    if (request.path === draftPath) { drafts++; return res(201, planModel('DRAFT', 'LOSS')); }
    if (request.path === `${versionPath}/validation`) { validations++; return res(409, { error: { code: 'PLANNING_PREREQUISITE_NOT_MET',
      message: 'internal message', details: { reason: 'PLAN_INPUTS_CHANGED' } } }); }
    return planFixture(request);
  });
  await env.page().login(); await tick(); env.page().openPlan();
  const page = env.page();
  await page.advance(); await page.advance();
  assert.match(page.data.error, /重新创建/); assert.equal(page.data.needsRestart, true);
  await page.advance(); assert.equal(validations, 1);
  page.restart(); await page.advance(); assert.equal(drafts, 2);
  const keys = env.requests.filter(r => r.path === draftPath).map(r => r.headers['Idempotency-Key']);
  assert.notEqual(keys[0], keys[1]);
  env.check();
});

test('the plan route enforces the profile gate and discards draft responses and attempt keys on session change', async () => {
  let release, drafts = 0, logins = 0;
  const env = mount(request => {
    if (request.path === `${auth}/login`) return res(200, { ...tokens(++logins === 1), userId: `user-${logins}`, sessionId: `session-${logins}` });
    if (request.path === draftPath) {
      if (++drafts === 1) return new Promise(resolve => { release = resolve; });
      return res(201, planModel('DRAFT', 'LOSS'));
    }
    return planFixture(request);
  });
  env.show(`/${plan}`); assert.equal(env.page().route, login);
  await env.page().login(); await tick();
  env.show(`/${plan}`); assert.equal(env.page().route, profile);
  const { session } = require('../.test-build/auth/runtime.js');
  await session.logout();
  await env.page().login(); await tick(); env.page().openPlan();
  const oldPage = env.page();
  const request = oldPage.advance(); await tick();
  await session.logout();
  assert.equal(oldPage.data.ready, false); assert.equal(oldPage.data.version, null);
  await env.page().login(); await tick(); env.page().openPlan();
  release(res(201, planModel('DRAFT', 'LOSS'))); await request;
  assert.equal(env.page().data.version, null); assert.equal(oldPage.data.version, null);
  await env.page().advance();
  const keys = env.requests.filter(r => r.path === draftPath).map(r => r.headers['Idempotency-Key']);
  assert.equal(drafts, 2); assert.notEqual(keys[0], keys[1]);
  env.check();
});

test('activation conflict reads the same version and returns from review to the existing home when already active', async () => {
  let active = false, reads = 0, writes = 0;
  const env = mount(request => {
    const { path } = request;
    if (path === reviewPath) return reject(409, 'WEEKLY_REVIEW_PREREQUISITE_NOT_MET');
    if (path === draftPath) return res(201, planModel('CONFIRMED', 'LOSS'));
    if (path === `${versionPath}/activation`) { writes++; active = true; return reject(409, 'INVALID_PLAN_TRANSITION'); }
    if (path === versionPath) { reads++; return res(200, planModel('ACTIVE', 'LOSS')); }
    if (path === activePlanPath && active) return res(200, planModel('ACTIVE', 'LOSS'));
    return planFixture(request);
  });
  await env.page().login(); await tick();
  const origin = env.page();
  origin.openReview(); await tick();
  await env.page().generate(); env.page().openPlan();
  await env.page().advance(); await env.page().advance(); await tick();
  assert.equal(env.page(), origin);
  assert.equal(origin.data.planState, 'ready');
  assert.equal(writes, 1); assert.equal(reads, 1);
  env.check();
});

test('activation is blocked when the server reevaluates screening after confirmation', async () => {
  let attempts = 0;
  const env = mount(request => {
    if (request.path === draftPath) return res(201, planModel('CONFIRMED', 'LOSS'));
    if (request.path === `${versionPath}/activation`) {
      attempts++;
      return res(409, { error: { code: 'PLANNING_PREREQUISITE_NOT_MET', message: 'do not display', details: { reason: 'PROFESSIONAL_REVIEW_REQUIRED' } } });
    }
    return planFixture(request);
  });
  await env.page().login(); await tick(); env.page().openPlan();
  const page = env.page();
  await page.advance(); await page.advance();
  assert.equal(page.data.version.status, 'CONFIRMED');
  assert.match(page.data.error, /筛查结果暂不允许.*咨询.*专业/);
  assert.equal(page.data.needsRestart, true);
  await page.advance();
  assert.equal(attempts, 1);
  assert.equal(env.page(), page);
  env.check();
});


const hbtiPath = '/api/v1/assessments/hbti';
const hbtiCurrent = `${hbtiPath}/results/current`;
const hbtiSubmit = `${hbtiPath}/submissions`;
const hbtiDefinition = version => `${hbtiPath}/definitions/${version}`;
const definition = (version = '1.0.0') => ({ version, displayName: '服务端问卷', answerMin: 2, answerMax: 4,
  limitation: 'HBTI is an exploratory behavioral tendency assessment, not a diagnosis.',
  items: ['q2', 'q1'].map((itemKey, i) => ({ itemKey, ordinal: i + 1, titleZh: `服务端题目 ${i + 1}`, hintZh: '服务端题目说明' })),
  dimensions: [{ code: 'AB', ordinal: 1, leftPole: 'A', rightPole: 'B', leftLabel: '标签甲', rightLabel: '标签乙', descriptionZh: `解释 ${version}` }] });
const hbtiResult = (definitionVersion = '1.0.0', typeCode = 'B') => ({ id: ID, definitionVersion, typeCode,
  scoringRuleVersion: 'test-rule', limitation: 'HBTI is an exploratory behavioral tendency assessment, not a diagnosis.',
  completedAt: '2026-01-01T00:00:00Z', dimensions: [{ dimensionCode: 'AB', chosenPole: 'B', leftScore: 99, rightScore: 1 }] });
const chooseHbti = (page, index, value) => page.chooseAnswer(event(value, { index }));
const fillHbti = page => { chooseHbti(page, 0, '2'); chooseHbti(page, 1, '4'); };

async function openHbti(env) {
  await env.page().login(); await tick();
  env.page().openHbti(); await tick();
  assert.equal(env.page().route, hbti);
  return env.page();
}

test('HBTI shows the owned result using labels from its historical definition and retakes using the current definition', async () => {
  const env = mount(request => {
    if (request.path === hbtiCurrent) return res(200, hbtiResult('0.9.0'));
    if (request.path === hbtiDefinition('0.9.0')) return res(200, definition('0.9.0'));
    if (request.path === hbtiDefinition('1.0.0')) return res(200, definition());
    if (request.path === hbtiSubmit) return res(201, { result: hbtiResult(), replayed: false });
    return planFixture(request);
  });
  const page = await openHbti(env);
  assert.equal(page.data.stage, 'result');
  assert.equal(page.data.result.typeCode, 'B');
  assert.equal(page.data.result.dimensions[0].chosenLabel, '标签乙');
  assert.equal(page.data.result.dimensions[0].leftScore, 99);
  assert.equal(page.data.result.dimensions[0].description, '解释 0.9.0');
  assert.match(page.data.result.limitation, /不用于诊断/);
  await page.retake();
  assert.deepEqual(page.data.questions.map(q => q.title), ['服务端题目 1', '服务端题目 2']);
  assert.deepEqual(page.data.scale, [2, 3, 4]);
  fillHbti(page); await page.submit();
  assert.equal(page.data.result.scoringRuleVersion, 'test-rule');
  assert.equal(page.data.result.dimensions[0].description, '解释 1.0.0');
  await page.retake();
  assert.equal(page.data.answered, 0);
  fillHbti(page); await page.submit();
  const writes = env.requests.filter(r => r.path === hbtiSubmit);
  assert.notEqual(writes[0].headers['Idempotency-Key'], writes[1].headers['Idempotency-Key']);
  env.check();
});

test('HBTI requires every in-range answer, suppresses duplicate taps and replays an uncertain submission unchanged', async () => {
  let release, writes = 0;
  const env = mount(request => {
    if (request.path === hbtiCurrent) return reject(404, 'ASSESSMENT_RESULT_NOT_FOUND');
    if (request.path === hbtiDefinition('1.0.0')) return res(200, definition());
    if (request.path === hbtiSubmit) {
      if (++writes === 1) return new Promise(resolve => { release = resolve; });
      if (writes === 2) return reject(409, 'REQUEST_ALREADY_IN_FLIGHT');
      return res(200, { result: hbtiResult(), replayed: true });
    }
    return planFixture(request);
  });
  const page = await openHbti(env);
  chooseHbti(page, 0, '2'); chooseHbti(page, 1, '5');
  await page.submit(); assert.match(page.data.error, /全部/); assert.equal(writes, 0);
  chooseHbti(page, 1, '4');
  const pending = page.submit(); await tick(); await page.submit();
  assert.equal(writes, 1); release({ offline: true }); await pending;
  assert.equal(page.data.retrySubmission, true);
  chooseHbti(page, 0, '3'); await page.submit();
  assert.match(page.data.error, /处理中/);
  await page.submit(); assert.equal(page.data.stage, 'result');
  const posts = env.requests.filter(r => r.path === hbtiSubmit);
  assert.deepEqual(posts[0].body, { definitionVersion: '1.0.0', answers: [{ itemKey: 'q2', value: 2 }, { itemKey: 'q1', value: 4 }] });
  assert.ok(posts[0].headers['Idempotency-Key']);
  assert.deepEqual(posts[0], posts[1]); assert.deepEqual(posts[0], posts[2]);
  env.check();
});

test('HBTI distinguishes read errors from no result, and definitive submission rejection unlocks edits', async () => {
  let reads = 0, defs = 0, writes = 0;
  const env = mount(request => {
    if (request.path === hbtiCurrent) return ++reads === 1 ? reject(404, 'UNRELATED') : reject(404, 'ASSESSMENT_RESULT_NOT_FOUND');
    if (request.path === hbtiDefinition('1.0.0')) return ++defs === 1 ? reject(404, 'ASSESSMENT_DEFINITION_NOT_FOUND') : res(200, definition());
    if (request.path === hbtiSubmit) return ++writes === 1 ? reject(400, 'INVALID_ASSESSMENT_ANSWERS') : res(201, { result: hbtiResult(), replayed: false });
    return planFixture(request);
  });
  const page = await openHbti(env);
  assert.equal(page.data.stage, 'error'); assert.equal(defs, 0);
  await page.load(); assert.match(page.data.error, /题库/);
  await page.load(); fillHbti(page);
  await page.submit(); assert.match(page.data.error, /答案/); assert.equal(page.data.retrySubmission, false);
  chooseHbti(page, 0, '3'); await page.submit();
  const posts = env.requests.filter(r => r.path === hbtiSubmit);
  assert.notEqual(posts[0].headers['Idempotency-Key'], posts[1].headers['Idempotency-Key']);
  assert.equal(posts[1].body.answers[0].value, 3);
  env.check();
});

test('the HBTI route enforces sign-in and profile initialization, clears answers on exit and ignores a late response after account switch', async () => {
  let logins = 0, release;
  const env = mount(request => {
    if (request.path === `${auth}/login`) return res(200, { ...tokens(++logins === 1), userId: `user-${logins}`, sessionId: `session-${logins}` });
    if (request.path === hbtiCurrent) return reject(404, 'ASSESSMENT_RESULT_NOT_FOUND');
    if (request.path === hbtiDefinition('1.0.0')) return res(200, definition());
    if (request.path === hbtiSubmit) return new Promise(resolve => { release = resolve; });
    return planFixture(request);
  });
  env.show(`/${hbti}`); assert.equal(env.page().route, login);
  await env.page().login(); await tick();
  env.show(`/${hbti}`); assert.equal(env.page().route, profile);
  assert.equal(env.requests.filter(r => r.path.startsWith(hbtiPath)).length, 0);
  env.page().logout(); await tick();
  const old = await openHbti(env); fillHbti(old);
  const pending = old.submit(); await tick();
  old.logout(); await tick();
  const next = await openHbti(env);
  release(res(201, { result: hbtiResult('1.0.0', 'OLD-ACCOUNT'), replayed: false })); await pending;
  assert.equal(old.data.answered, 0); assert.deepEqual(old.data.questions, []); assert.equal(old.data.result, null);
  assert.equal(next.data.answered, 0); assert.equal(next.data.result, null);
  assert.doesNotMatch(JSON.stringify(next.data), /OLD-ACCOUNT/);
  env.check();
});

test('plan opens HBTI only when required and continues the same goal after successful assessment', async () => {
  let complete = false;
  const env = mount(request => {
    if (request.path === draftPath && !complete) return res(409, { error: { code: 'PLANNING_PREREQUISITE_NOT_MET', message: 'internal', details: { reason: 'ASSESSMENT_REQUIRED' } } });
    if (request.path === draftPath) return res(201, planModel('DRAFT', request.body.goal));
    if (request.path === hbtiCurrent) return reject(404, 'ASSESSMENT_RESULT_NOT_FOUND');
    if (request.path === hbtiDefinition('1.0.0')) return res(200, definition());
    if (request.path === hbtiSubmit) { complete = true; return res(201, { result: hbtiResult(), replayed: false }); }
    return planFixture(request);
  });
  await env.page().login(); await tick(); env.page().openPlan();
  const editor = env.page();
  editor.chooseGoal(event(null, { goal: 'GAIN' }));
  await editor.advance(); assert.equal(editor.data.offerAssessment, true);
  editor.openAssessment(); await tick(); assert.equal(env.page().route, hbti);
  wx.navigateBack({}); assert.equal(editor.data.offerAssessment, true);
  editor.openAssessment(); await tick();
  const survey = env.page(); fillHbti(survey); await survey.submit(); survey.returnToPlan();
  assert.equal(env.page(), editor); assert.equal(editor.data.goal, 'GAIN'); assert.equal(editor.data.offerAssessment, false);
  await editor.advance();
  const drafts = env.requests.filter(r => r.path === draftPath);
  assert.deepEqual(drafts.map(r => r.body.goal), ['GAIN', 'GAIN']);
  assert.equal(editor.data.version.status, 'DRAFT');
  env.check();
});


test('an unavailable historical definition never substitutes labels or scores from another definition', async () => {
  const env = mount(request => {
    if (request.path === hbtiCurrent) return res(200, hbtiResult('0.9.0'));
    if (request.path === hbtiDefinition('0.9.0')) return reject(404, 'ASSESSMENT_DEFINITION_NOT_FOUND');
    return planFixture(request);
  });
  const page = await openHbti(env);
  assert.equal(page.data.stage, 'result');
  assert.equal(page.data.result.labelsUnavailable, true);
  assert.equal(page.data.result.dimensions[0].chosenLabel, 'B');
  assert.equal(page.data.result.dimensions[0].leftScore, 99);
  assert.equal(page.data.result.dimensions[0].description, '');
  assert.ok(!env.requests.some(r => r.path === hbtiDefinition('1.0.0')));
  env.check();
});

test('unloading HBTI while its definition is in flight discards the response without changing the next visit', async () => {
  let release, defs = 0;
  const env = mount(request => {
    if (request.path === hbtiCurrent) return reject(404, 'ASSESSMENT_RESULT_NOT_FOUND');
    if (request.path === hbtiDefinition('1.0.0')) {
      if (++defs === 1) return new Promise(resolve => { release = resolve; });
      return res(200, definition());
    }
    return planFixture(request);
  });
  const old = await openHbti(env);
  assert.equal(old.data.stage, 'loading');
  wx.navigateBack({});
  env.page().openHbti(); await tick();
  const next = env.page();
  assert.equal(next.data.stage, 'survey');
  release(res(200, { ...definition(), displayName: 'outdated response' })); await tick();
  assert.equal(old.data.stage, 'idle'); assert.deepEqual(old.data.questions, []);
  assert.equal(next.data.name, '服务端问卷');
  env.check();
});

test('privacy and terms open without credentials and cannot strand a private page after logout', async () => {
  const env = mount(({ path }) => {
    if (path === `${auth}/login`) return res(200, tokens(true));
    if (path === `${auth}/logout`) return res(204);
  });
  env.page().openLegal();
  assert.equal(env.page().route, legal);
  env.app.onShow();
  assert.equal(env.page().route, legal);
  assert.deepEqual(env.requests, []);
  wx.navigateBack();
  env.page().chooseBind();
  env.page().openLegal();
  assert.equal(env.page().route, legal);
  wx.navigateBack();
  assert.equal(env.page().route, bind);
  assert.equal(env.page().data.showForm, true);
  wx.navigateBack();
  await env.page().login();
  const profilePage = env.page();
  assert.equal(profilePage.route, profile);
  profilePage.openLegal();
  assert.equal(env.page().route, legal);
  wx.navigateBack();
  assert.equal(env.page(), profilePage);
  profilePage.openLegal();
  const { session } = require('../.test-build/auth/runtime.js');
  assert.equal(await session.logout(), 'revoked');
  assert.equal(env.page().route, login);
  env.show(`/${legal}`, true);
  assert.equal(env.page().data.standalone, true);
  env.app.onShow();
  assert.equal(env.page().route, legal);
  env.page().returnToApp();
  assert.equal(env.page().route, login);
  assert.deepEqual(env.requests.map(({ path }) => path), [`${auth}/login`, `${auth}/logout`]);
  env.check();
});

test('meal differentiates retryable reads, empty or blocked days and recoverable food detail', async () => {
  let dayReads = 0, foodReads = 0;
  const env = mount(({ path, query }) => {
    if (path === `${auth}/login`) return res(200, tokens(false));
    if (path === '/api/v1/profile') return res(200, { timeZone: 'Asia/Hong_Kong' });
    if (path.endsWith('/meals')) {
      const date = path.split('/').at(-2);
      if (++dayReads === 2) return { offline: true };
      return res(200, dayReads === 4 ? manual(date) : none(date));
    }
    if (path === '/api/v1/foods') return res(200, { items: [food(FOOD_G, '测试食品', 'G')], page: Number(query.page), pageSize: 20, totalItems: 1 });
    if (path === `/api/v1/foods/${FOOD_G}`) {
      foodReads++;
      return foodReads === 1 ? { offline: true } : res(200, food(FOOD_G, '测试食品', 'G'));
    }
  });
  await env.page().login();
  await tick();
  const date = env.page().data.date;
  const form = env.show(`/${meal}?date=${date}`);
  await tick();
  assert.equal(form.data.reloadMode, 'read');
  assert.match(form.data.error, /网络.*重试/);
  await form.loadLatest();
  assert.equal(form.data.blocked, false);
  await form.save();
  assert.match(form.data.error, /至少添加一项食品/);
  form.browseFoods();
  await sleep(330);
  await form.chooseFood(event(undefined, { id: FOOD_G }));
  assert.equal(form.data.canRetryFood, true);
  assert.match(form.data.foodError, /食品详情.*重试/);
  await form.retryFoodDetail();
  assert.equal(form.data.selected.id, FOOD_G);
  assert.equal(form.data.canRetryFood, false);
  await form.loadLatest();
  assert.equal(form.data.blocked, true);
  assert.equal(form.data.reloadMode, '');
  assert.match(form.data.error, /全天汇总.*返回首页/);
  env.check();
});
