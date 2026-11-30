const assert = require('node:assert/strict');
const { test } = require('node:test');
const { zonedToday, shiftDate, profilePayload, profileDraft, mealPayload, mealTag, describeError, nutrient } = require('../.test-build/nutrition/model.js');
const { FoodSearch } = require('../.test-build/nutrition/search.js');
const { createNutritionApi } = require('../.test-build/nutrition/api.js');
const { createAttempts } = require('../.test-build/nutrition/attempts.js');
const { ApiError } = require('../.test-build/api/contract.js');

const date = '2026-11-22';
const draft = { mealType: 'LUNCH', localTime: '12:10:45', items: [
  { itemId: 'historical', foodId: 'old-food', amount: '1.125', unit: 'ML' },
  { itemId: '', foodId: 'new-food', amount: '0.001', unit: 'G' },
] };

test('dates are computed in the profile zone, not the host zone or UTC date; subtract calendar days', () => {
  const now = new Date('2026-11-21T17:00:00Z');
  assert.equal(zonedToday('Asia/Shanghai', now), date);
  assert.equal(zonedToday('America/Denver', now), '2026-11-21');
  assert.equal(shiftDate('2024-03-01', -1), '2024-02-29');
  assert.equal(shiftDate('2025-02-29', -1), undefined);
});

test('profile requires all measurements and real, past date; sends only the documented fields', () => {
  const valid = { dateOfBirth: '1995-07-04', calculationSex: 'FEMALE', heightCm: '172', currentWeightKg: '70.5', targetWeightKg: '68', activityLevel: 'LIGHT', timeZone: 'Asia/Shanghai' };
  assert.deepEqual(profilePayload({...valid, userId:'not-a-body-field'}, date), {...valid, heightCm:172, currentWeightKg:70.5, targetWeightKg:68});
  for (const patch of [{ heightCm:'' }, { targetWeightKg:'29' }, { dateOfBirth:date }, { dateOfBirth:'2001-02-29' }, { calculationSex:'' }, { activityLevel:'' }, { timeZone:'' }]) {
    assert.throws(() => profilePayload({...valid,...patch}, date));
  }
});

test('meal updates preserve historical snapshots and strict units; null nutrient never becomes zero', () => {
  assert.deepEqual(mealPayload(draft), { mealType: 'LUNCH', localTime:'12:10:45', items:[
    { itemId:'historical', amount:1.125, unit:'ML' }, { foodId:'new-food', amount:.001, unit:'G' },
  ] });
  assert.equal(mealPayload({...draft, localTime:''}).localTime, null);
  for (const amount of ['', '0', '0.0001', '1e2', '5000.001', '-1']) assert.throws(() => mealPayload({...draft, items:[{ ...draft.items[0], amount }]}));
  assert.equal(nutrient(null, 'mg'), '未知');
  assert.equal(nutrient(0, 'mg'), '0 mg');
});

test('business API carries POST idempotency, update/delete If-Match, and consumes a fresh ETag header', async () => {
  const calls = [];
  const api = createNutritionApi(async options => { calls.push(options); return {data:{}, headers:{etag:'"3"'}}; });
  const body = mealPayload(draft);
  await api.saveProfile(profilePayload({dateOfBirth:'1990-06-07',calculationSex:'MALE',heightCm:'180',currentWeightKg:'72',targetWeightKg:'71',activityLevel:'LIGHT',timeZone:'Asia/Shanghai'}, date));
  await api.day(date);
  await api.findFoods('燕麦', 0);
  await api.food('oats');
  const posted = await api.createMeal(date, body, 'creation-key');
  await api.updateMeal(date,'an-id',body,mealTag(3, posted.headers.etag));
  await api.deleteMeal(date,'an-id',mealTag(4));
  assert.deepEqual(calls.slice(1), [
    {path:`/api/v1/tracking/days/${date}/meals`}, {path:'/api/v1/foods',query:{keyword:'燕麦',page:0,pageSize:20}}, {path:'/api/v1/foods/oats'},
    {path:`/api/v1/tracking/days/${date}/meals`,method:'POST',data:body,idempotencyKey:'creation-key'},
    {path:`/api/v1/tracking/days/${date}/meals/an-id`,method:'PUT',data:body,ifMatch:'"3"'},
    {path:`/api/v1/tracking/days/${date}/meals/an-id`,method:'DELETE',ifMatch:'"4"'},
  ]);
  assert.throws(() => mealTag(2, 'W/"2"'));
  assert.throws(() => mealTag(2, '"3"'));
});

test('search debounces, discards stale responses, paginates and retries only the failed page', async () => {
  let timer, state;
  const pending = [];
  const search = new FoodSearch((keyword,page) => new Promise((resolve,reject) => pending.push({keyword,page,resolve,reject})),
    next => state=next, fn => { timer=fn; return () => { if(timer===fn) timer=undefined; }; });
  search.setKeyword('燕'); search.setKeyword('燕麦');
  assert.equal(pending.length, 0);
  timer();
  assert.equal(pending[0].keyword, '燕麦');
  search.setKeyword(' 牛奶 '); timer();
  pending[0].resolve({items:[{id:'old'}],page:0,pageSize:20,totalItems:1}); await Promise.resolve();
  assert.deepEqual(state.items, []);
  pending[1].resolve({items:[{id:'one'}],page:0,pageSize:20,totalItems:21}); await Promise.resolve();
  assert.equal(state.more,true);
  search.loadMore(); search.loadMore();
  assert.deepEqual(pending.slice(2).map(x => [x.keyword,x.page]), [['牛奶',1]]);
  pending[2].reject(Error()); await Promise.resolve();
  assert.equal(state.phase,'error');
  assert.deepEqual(state.items,[{id:'one'}]);
  search.retry();
  pending[3].resolve({items:[{id:'one'},{id:'two'}],page:1,pageSize:20,totalItems:21}); await Promise.resolve();
  assert.equal(state.more,false);
  assert.deepEqual(state.items,[{id:'one'},{id:'two'}]);
});

test('an ambiguous create reuses the same key and body; a completed create starts a new attempt', () => {
  const attempts = createAttempts();
  const first = attempts.start('account', date, mealPayload(draft));
  assert.equal(attempts.get('account', date), first);
  assert.equal(attempts.start('account', date, mealPayload({...draft,localTime:''})), first);
  attempts.finish(first);
  const next = attempts.start('account', date, first.body);
  assert.notEqual(first.key,next.key);
  attempts.clear();
  assert.equal(attempts.get('account', date), undefined);
});

test('conflict messages distinguish blocked manual dates, unavailable foods and stale versions', () => {
  assert.match(describeError(new ApiError('MEAL_NUTRITION_SOURCE_CONFLICT','ignored',409)), /全天汇总/);
  assert.match(describeError(new ApiError('MEAL_FOOD_UNAVAILABLE','ignored',409)), /停用/);
  assert.match(describeError(new ApiError('MEAL_VERSION_CONFLICT','ignored',412)), /最新/);
});
test('profile response becomes an editable draft without losing a saved IANA zone', () => {
  const stored = { userId: 'u', dateOfBirth: '1990-06-07', calculationSex: 'MALE', heightCm: 180,
    currentWeightKg: 72.5, targetWeightKg: 71, activityLevel: 'LIGHT', timeZone: 'America/Los_Angeles' };
  const draft = profileDraft(stored);
  assert.deepEqual(draft, { dateOfBirth: '1990-06-07', calculationSex: 'MALE', heightCm: '180',
    currentWeightKg: '72.5', targetWeightKg: '71', activityLevel: 'LIGHT', timeZone: 'America/Los_Angeles' });
  const { userId, ...payload } = stored;
  assert.deepEqual(profilePayload(draft, '2026-11-29'), payload);
  assert.throws(() => profileDraft({ ...stored, heightCm: null }), { code: 'INVALID_RESPONSE' });
});

test('screening uses the five explicit booleans and only the documented requests and result fields', async () => {
  const { screeningPayload } = require('../.test-build/nutrition/screening.js');
  const answers = { pregnantOrBreastfeeding: false, eatingDisorderHistory: false, medicalGuidanceRequired: true,
    weightAffectingMedication: false, concerningSymptoms: false };
  assert.throws(() => screeningPayload({ ...answers, concerningSymptoms: null }), /逐项/);
  assert.deepEqual(screeningPayload({ ...answers, userId: 'not-a-body-field' }), answers);
  const result = { id: 's1', version: 1, status: 'PROFESSIONAL_REVIEW', automaticPlanningAllowed: false,
    reasonCodes: ['MEDICAL_REVIEW'], guidance: 'Server guidance.', createdAt: '2026-11-29T00:00:00Z' };
  const calls = [];
  let readMode = 'empty';
  const api = createNutritionApi(async options => {
    calls.push(options);
    if (!options.method && readMode === 'empty') throw new ApiError('PROFILE_NOT_FOUND', '', 404);
    if (!options.method && readMode === 'other404') throw new ApiError('HTTP_ERROR', '', 404);
    return { status: options.method ? 201 : 200, data: { ...result,
      ...(readMode === 'malformed' ? { automaticPlanningAllowed: 'false' } : {}), unrelated: 'not-a-result-field' }, headers: {} };
  });
  assert.equal(await api.currentScreening(), null);
  assert.deepEqual(await api.submitScreening(answers), result);
  assert.deepEqual(calls, [{ path: '/api/v1/profile/screenings/current' },
    { path: '/api/v1/profile/screenings', method: 'POST', data: answers }]);
  readMode = 'other404';
  await assert.rejects(api.currentScreening(), { code: 'HTTP_ERROR' });
  readMode = 'malformed';
  await assert.rejects(api.currentScreening(), { code: 'INVALID_RESPONSE' });
});
