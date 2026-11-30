const assert = require('node:assert/strict');
const { test } = require('node:test');
const { trainingPayload } = require('../.test-build/training/model.js');
const { trackingDates } = require('../.test-build/tracking/dates.js');

const today = '2026-11-26';
const firstDate = '2026-08-28';
const draft = { localDate: today, trainingType: 'STRENGTH', durationMinutes: '60', intensity: 'HIGH' };

test('training payload accepts both inclusive date and duration boundaries and sends only contract fields', () => {
  assert.deepEqual(trainingPayload({ ...draft, extra: 'ignored', durationMinutes: '1' }, today), { ...draft, durationMinutes: 1 });
  assert.deepEqual(trainingPayload({ ...draft, localDate: firstDate, durationMinutes: '600' }, today), { ...draft, localDate: firstDate, durationMinutes: 600 });
  for (const trainingType of ['STRENGTH', 'CARDIO', 'MOBILITY', 'SPORT', 'OTHER']) {
    for (const intensity of ['LOW', 'MODERATE', 'HIGH']) {
      assert.deepEqual(trainingPayload({ ...draft, trainingType, intensity }, today), { ...draft, trainingType, intensity, durationMinutes: 60 });
    }
  }
});

test('training payload rejects invalid dates, choices and non-integer or out-of-range minutes', () => {
  for (const localDate of ['2026-08-27', '2026-11-27', '2026-09-31', '2026-9-15', '']) {
    assert.throws(() => trainingPayload({ ...draft, localDate }, today), /日期/);
  }
  for (const durationMinutes of ['', '0', '-1', '3.0', '1.5', '1e2', '601', 'Infinity', '9007199254740993']) {
    assert.throws(() => trainingPayload({ ...draft, durationMinutes }, today), /正整数/);
  }
  assert.throws(() => trainingPayload({ ...draft, trainingType: '' }, today), /类型/);
  assert.throws(() => trainingPayload({ ...draft, intensity: 'MEDIUM' }, today), /强度/);
});

test('tracking bounds follow the profile zone across local midnight and reject a missing zone', () => {
  const now = new Date('2026-11-25T17:00:00Z');
  assert.deepEqual(trackingDates('Asia/Hong_Kong', now), { today, firstDate });
  assert.deepEqual(trackingDates('America/Denver', now), { today: '2026-11-25', firstDate: '2026-08-27' });
  assert.equal(trackingDates(undefined, now), undefined);
});
