const assert = require('node:assert/strict');
const { test } = require('node:test');
const { dailyPayload } = require('../.test-build/tracking/daily-model.js');

const today = '2026-11-26';
const first = '2026-08-28';
const metrics = (draft, date = today) => dailyPayload('metrics', date, draft, today);
const macros = { energyKcal: '0', proteinG: '0', carbohydrateG: '1000', fatG: '12.345' };
const manual = (draft = macros, date = today) => dailyPayload('manual', date, draft, today);

test('daily metrics require a measurement, omit blanks, preserve zero and accept inclusive boundaries', () => {
  assert.throws(() => metrics({ steps: ' ', sleepQuality: '', energyKcal: '10' }), /至少/);
  assert.deepEqual(metrics({ steps: '0', activityMinutes: '', energyKcal: '10' }), { localDate: today, steps: 0 });
  assert.deepEqual(metrics({ weightKg: '350', steps: '100000', sleepMinutes: '1440', activityMinutes: '1440', sleepQuality: '5' }, first),
    { localDate: first, weightKg: 350, steps: 100000, sleepMinutes: 1440, activityMinutes: 1440, sleepQuality: 5 });
  assert.deepEqual(metrics({ weightKg: '30', sleepQuality: '1', sleepMinutes: '0', activityMinutes: '0' }),
    { localDate: today, weightKg: 30, sleepQuality: 1, sleepMinutes: 0, activityMinutes: 0 });
  assert.equal(metrics({ weightKg: '72.355' }).weightKg, 72.355);
  for (const [key, raw] of [['weightKg', '29.99'], ['weightKg', '350.01'], ['steps', '100001'], ['steps', '1.0'],
    ['activityMinutes', '1441'], ['sleepMinutes', '-1'], ['sleepMinutes', '1.5'], ['sleepQuality', '0'], ['sleepQuality', '6'], ['sleepQuality', '1e0']]) {
    assert.throws(() => metrics({ [key]: raw }), /须/);
  }
});

test('manual nutrition requires all four fields and accepts zero and backend decimal/range boundaries', () => {
  assert.deepEqual(manual(macros, first), { localDate: first, energyKcal: 0, proteinG: 0, carbohydrateG: 1000, fatG: 12.345 });
  assert.equal(manual({ ...macros, energyKcal: '10000' }).energyKcal, 10000);
  for (const field of Object.keys(macros)) assert.throws(() => manual({ ...macros, [field]: '' }), /请输入/);
  for (const [field, raw] of [['energyKcal', '4.0'], ['energyKcal', '-1'], ['energyKcal', '10001'], ['proteinG', '1000.01'],
    ['fatG', 'NaN'], ['carbohydrateG', '1e2'], ['fatG', '-0.01']]) assert.throws(() => manual({ ...macros, [field]: raw }), /须/);
  for (const date of ['2026-08-27', '2026-11-27', '2026-09-31']) {
    assert.throws(() => manual(macros, date), /日期/);
    assert.throws(() => metrics({ steps: '1' }, date), /日期/);
  }
});
