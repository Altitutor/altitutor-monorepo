/**
 * Tests for quick filter placeholder resolution
 */

import { resolveQuickFilterPlaceholders } from '../quick-filters';

describe('resolveQuickFilterPlaceholders', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2024-01-15')); // Monday
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves $ME$ with currentUserId', () => {
    const config = { user_id: ['$ME$'] };
    expect(resolveQuickFilterPlaceholders(config, 'user-123')).toEqual({
      user_id: ['user-123'],
    });
  });

  it('keeps $ME$ when currentUserId is undefined', () => {
    const config = { user_id: ['$ME$'] };
    expect(resolveQuickFilterPlaceholders(config)).toEqual({ user_id: ['$ME$'] });
  });

  it('resolves $TODAY$ to YYYY-MM-DD', () => {
    const config = { from: ['$TODAY$'] };
    expect(resolveQuickFilterPlaceholders(config)).toEqual({ from: ['2024-01-15'] });
  });

  it('resolves $TOMORROW$ and $YESTERDAY$', () => {
    expect(resolveQuickFilterPlaceholders({ d: ['$TOMORROW$'] })).toEqual({
      d: ['2024-01-16'],
    });
    expect(resolveQuickFilterPlaceholders({ d: ['$YESTERDAY$'] })).toEqual({
      d: ['2024-01-14'],
    });
  });

  it('resolves $THIS_WEEK$ based on from/to key', () => {
    const config = { from: ['$THIS_WEEK$'], to: ['$THIS_WEEK$'] };
    const result = resolveQuickFilterPlaceholders(config);
    expect(result.from?.[0]).toBe('2024-01-15'); // Monday
    expect(result.to?.[0]).toBe('2024-01-21'); // Sunday
  });

  it('recomputes saved relative bounds when the Adelaide calendar date changes', () => {
    const marker = { token: '$TODAY-3$', fromKey: 'start', toKey: 'end', operator: 'between' };
    const saved = resolveQuickFilterPlaceholders({ date__relative: [marker] });
    expect(saved).toEqual({ date__relative: [marker], start: ['2024-01-12'], end: ['2024-01-12'] });

    jest.setSystemTime(new Date('2024-01-21T14:00:00Z'));
    expect(resolveQuickFilterPlaceholders(saved)).toEqual({
      date__relative: [marker], start: ['2024-01-19'], end: ['2024-01-19'],
    });
    expect(resolveQuickFilterPlaceholders({
      start: ['$MONDAY_THIS_WEEK$'], end: ['$SUNDAY_THIS_WEEK$'], offset: ['$TODAY+2$'],
    })).toEqual({ start: ['2024-01-22'], end: ['2024-01-28'], offset: ['2024-01-24'] });
  });

  it('uses the selected calendar timezone for relative days', () => {
    jest.setSystemTime(new Date('2024-01-21T14:00:00Z'));
    const config = { date__relative: [{ token: '$TODAY$', fromKey: 'from', toKey: 'to', operator: 'between' }] };
    expect(resolveQuickFilterPlaceholders(config, undefined, 'America/Los_Angeles')).toMatchObject({
      from: ['2024-01-21'], to: ['2024-01-21'],
    });
  });

  it.each([
    { operator: 'on_or_before', absolute: 'from', relative: 'to' },
    { operator: 'on_or_after', absolute: 'to', relative: 'from' },
  ])('preserves an independent $absolute bound alongside $operator', ({ operator, absolute, relative }) => {
    const marker = { token: '$TODAY$', fromKey: 'from', toKey: 'to', operator };
    const saved = { [absolute]: ['2024-01-01'], date__relative: [marker] };
    const resolved = resolveQuickFilterPlaceholders(saved, undefined, 'America/Los_Angeles');
    expect(resolved).toMatchObject({ [absolute]: ['2024-01-01'], [relative]: ['2024-01-14'] });
    expect(resolveQuickFilterPlaceholders(resolved, undefined, 'Australia/Adelaide')).toMatchObject({
      [absolute]: ['2024-01-01'], [relative]: ['2024-01-15'],
    });
  });

  it('passes through non-placeholder strings', () => {
    const config = { status: ['ACTIVE', 'INACTIVE'] };
    expect(resolveQuickFilterPlaceholders(config)).toEqual(config);
  });
});
