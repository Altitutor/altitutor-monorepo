import assert from 'node:assert/strict';
import test from 'node:test';

import { parseDailyStudySettings, parseDesiredRetention } from './flashcard-settings-model';

const valid = { newLimit: '0', reviewLimit: '9999', timezone: ' Australia/Adelaide ' };

test('accepts study allowance boundaries and trims the timezone', () => {
  assert.deepEqual(parseDailyStudySettings(valid), { newLimit: 0, reviewLimit: 9999, timezone: 'Australia/Adelaide' });
});

test('rejects blank or non-integer allowances and unusable timezones', () => {
  for (const newLimit of ['', '3.5', '-1', '10000', '1e3']) {
    assert.equal(parseDailyStudySettings({ ...valid, newLimit }), null);
  }
  assert.equal(parseDailyStudySettings({ ...valid, timezone: 'Invalid/City' }), null);
});

test('accepts decimal retention from either keyboard separator', () => {
  assert.equal(parseDesiredRetention('0,80'), 0.8);
  assert.equal(parseDesiredRetention('0.95'), 0.95);
  for (const value of ['0.79', '0.96', '', '8e-1']) assert.equal(parseDesiredRetention(value), null);
});
