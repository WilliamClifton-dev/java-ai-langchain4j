const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApi } = require('../.test-build/api/http.js');
const { ApiError } = require('../.test-build/api/contract.js');
const { SessionManager } = require('../.test-build/auth/session.js');

const planPath = '/api/v1/plans/active';
const reviewPath = '/api/v1/tracking/weekly-reviews';
const reviewId = '11111111-0000-4000-8000-000000000001';
const windowEnd = '2026-08-14';
const planFixture = {
  id: 'plan-version', planId: 'plan', versionNo: 1, status: 'ACTIVE', goal: 'LOSS',
  formulaVersion: 'MIFFLIN_ST_JEOR_METRIC_V1', targetPolicyVersion: 'V1', bmi: 25.71,
  bmrKcalPerDay: 1374, tdeeKcalPerDay: 2130, energyMinKcalPerDay: 1630, energyMaxKcalPerDay: 1880,
  weeklyWeightChangeMinPercent: -0.75, weeklyWeightChangeMaxPercent: -0.25,
  createdAt: '2026-08-08T00:00:00Z', validatedAt: '2026-08-08T00:00:00Z',
  confirmedAt: '2026-08-08T00:00:00Z', activatedAt: '2026-08-08T00:00:00Z', replacedAt: null,
  guidance: 'Targets are planning estimates, not medical prescriptions or guaranteed outcomes.',
};
const reviewFixture = {
  id: reviewId, planVersionId: planFixture.id, windowStart: '2026-08-08', windowEnd, versionNo: 1,
  policyVersion: 'DETERMINISTIC_WEEKLY_REVIEW_V1', weightObservationDays: 2, nutritionLoggedDays: 0,
  stepsObservedDays: 0, sleepObservedDays: 1, trainingDays: 0, averageWeightKg: 71.25,
  weightTrendPercent: null, nutritionAdherencePercent: null, averageSteps: null, averageSleepMinutes: 0,
  totalTrainingMinutes: 0, recommendation: 'INSUFFICIENT_DATA', proposedEnergyDeltaKcalPerDay: 0,
  reason: 'MINIMUM_COVERAGE_NOT_MET', createdAt: '2026-08-14T00:00:00Z',
  limitation: 'This deterministic review is a planning aid, not medical advice or a diagnosis. Proposed changes are not applied automatically.',
};

test('active plan parses the backend ranges and estimates and localizes each goal and guidance', () => {
  const { parseActivePlan } = require('../.test-build/review/model.js');
  for (const [goal, label] of [['LOSS', '减重'], ['MAINTENANCE', '维持体重'], ['GAIN', '增重']]) {
    const plan = parseActivePlan({ ...planFixture, goal });
    assert.equal(plan.goalLabel, label);
    assert.equal(plan.bmi, 25.71);
    assert.equal(plan.bmrKcalPerDay, 1374);
    assert.equal(plan.tdeeKcalPerDay, 2130);
    assert.equal(plan.energyMinKcalPerDay, 1630);
    assert.equal(plan.energyMaxKcalPerDay, 1880);
    assert.equal(plan.weeklyWeightChangeMinPercent, -0.75);
    assert.equal(plan.weeklyWeightChangeMaxPercent, -0.25);
    assert.match(plan.guidance, /非医疗处方.*不保证/);
  }
  assert.throws(() => parseActivePlan({ ...planFixture, status: 'DRAFT' }), { code: 'INVALID_RESPONSE' });
  assert.throws(() => parseActivePlan({ ...planFixture, bmi: '25.71' }), { code: 'INVALID_RESPONSE' });
});

test('weekly review distinguishes missing values from zero and presents server recommendations and deltas', () => {
  const { parseWeeklyReview } = require('../.test-build/review/model.js');
  const sparse = parseWeeklyReview(reviewFixture);
  assert.match(sparse.trendText, /不足 3 天/);
  assert.match(sparse.adherenceText, /没有饮食记录/);
  assert.equal(sparse.averageWeightKg, 71.25);
  assert.equal(sparse.averageSleepMinutes, 0);
  assert.equal(sparse.averageSteps, null);
  assert.equal(sparse.recommendationLabel, '记录不足，暂不建议调整');
  assert.match(sparse.limitation, /系统不会自动应用/);
  for (const [recommendation, delta, label, text] of [
    ['HOLD', 0, '维持当前热量目标', '0 kcal/天'],
    ['INCREASE_ENERGY', 100, '提高每日热量目标', '+100 kcal/天'],
    ['DECREASE_ENERGY', -100, '降低每日热量目标', '-100 kcal/天'],
  ]) {
    const result = parseWeeklyReview({ ...reviewFixture, recommendation, proposedEnergyDeltaKcalPerDay: delta,
      weightObservationDays: 3, nutritionLoggedDays: 4, weightTrendPercent: 0, nutritionAdherencePercent: 0 });
    assert.equal(result.trendText, '0%');
    assert.equal(result.adherenceText, '0%');
    assert.equal(result.recommendationLabel, label);
    assert.equal(result.energyDeltaText, text);
  }
  assert.throws(() => parseWeeklyReview({ ...reviewFixture, recommendation: 'APPLY' }), { code: 'INVALID_RESPONSE' });
  assert.throws(() => parseWeeklyReview({ ...reviewFixture, windowStart: '2026-02-30' }), { code: 'INVALID_RESPONSE' });
});

test('the entire seven-day window is bounded in the profile time zone', () => {
  const { reviewDates } = require('../.test-build/review/model.js');
  const instant = new Date('2026-08-13T17:00:00Z');
  assert.deepEqual(reviewDates('Asia/Hong_Kong', instant), { today: windowEnd, firstDate: '2026-05-22' });
  assert.deepEqual(reviewDates('UTC', instant), { today: '2026-08-13', firstDate: '2026-05-21' });
  assert.equal(reviewDates('Unknown/Zone', instant), undefined);
});

test('requests use the existing Bearer transport and distinguish create, replay and detail response shapes', async () => {
  const { createReviewApi } = require('../.test-build/review/api.js');
  const requests = [];
  const responses = [
    [200, { userId: 'user-1', sessionId: 'session-1', accessToken: 'test-access', refreshToken: 'test-refresh',
      accessExpiresAt: '2099-01-01T00:00:00Z', refreshExpiresAt: '2099-01-02T00:00:00Z', profileInitializationRequired: false }],
    [200, planFixture], [201, { review: reviewFixture, replayed: false }],
    [200, { review: reviewFixture, replayed: true }], [200, reviewFixture],
    [200, { review: reviewFixture, replayed: false }],
    [201, { review: { ...reviewFixture, windowEnd: '2026-08-15' }, replayed: false }],
    [200, { ...reviewFixture, id: '11111111-0000-4000-8000-000000000002' }],
  ];
  const session = new SessionManager(createApi(async request => {
    requests.push(request);
    const [status, data] = responses.shift();
    return { status, data, headers: {} };
  }), async () => 'test-code');
  const api = createReviewApi(options => session.request(options));
  await session.signIn({ kind: 'login' });
  assert.equal((await api.activePlan()).goalLabel, '减重');
  assert.equal((await api.generate(windowEnd)).replayed, false);
  assert.equal((await api.generate(windowEnd)).replayed, true);
  assert.equal((await api.detail(reviewId)).id, reviewId);
  await assert.rejects(api.generate(windowEnd), { code: 'INVALID_RESPONSE' });
  await assert.rejects(api.generate(windowEnd), { code: 'INVALID_RESPONSE' });
  await assert.rejects(api.detail(reviewId), { code: 'INVALID_RESPONSE' });
  const requestCount = requests.length;
  await assert.rejects(api.detail('../plans/active'), { code: 'INVALID_WEEKLY_REVIEW_ID' });
  assert.equal(requests.length, requestCount);
  assert.deepEqual(requests.slice(1, 5).map(({ method, path }) => [method, path]), [
    ['GET', planPath], ['POST', reviewPath], ['POST', reviewPath], ['GET', `${reviewPath}/${reviewId}`],
  ]);
  assert.deepEqual(requests[2].data, { windowEnd });
  for (const { method, headers } of requests.slice(1)) assert.deepEqual(headers, method === 'POST'
    ? { 'Content-Type': 'application/json', Authorization: 'Bearer test-access' } : { Authorization: 'Bearer test-access' });
});

test('only the documented plan 404 is empty; review 400, 404 and 409 have actionable messages', async () => {
  const { createReviewApi } = require('../.test-build/review/api.js');
  const { reviewError } = require('../.test-build/review/model.js');
  const apiWithError = (status, code) => createReviewApi(async () => { throw new ApiError(code, 'internal diagnostic', status); });
  assert.equal(await apiWithError(404, 'PLAN_VERSION_NOT_FOUND').activePlan(), null);
  await assert.rejects(apiWithError(404, 'HTTP_ERROR').activePlan(), { code: 'HTTP_ERROR' });
  for (const [status, code, operation, message] of [
    [400, 'INVALID_WEEKLY_REVIEW_REQUEST', 'generate', /日期.*重新选择/],
    [400, 'VALIDATION_ERROR', 'generate', /日期.*重新选择/],
    [409, 'WEEKLY_REVIEW_PREREQUISITE_NOT_MET', 'generate', /档案.*生效方案/],
    [404, 'WEEKLY_REVIEW_NOT_FOUND', 'detail', /找不到.*重新生成/],
  ]) {
    await assert.rejects(apiWithError(status, code)[operation](operation === 'detail' ? reviewId : windowEnd), error => {
      assert.match(reviewError(error), message);
      assert.doesNotMatch(reviewError(error), /internal diagnostic/);
      return true;
    });
  }
});
