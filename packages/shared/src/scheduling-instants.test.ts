import { possibleSchedulingInstants, wallTimeOf } from './scheduling-instants';

describe('scheduling a dated occurrence', () => {
  it('stores one instant independently of the timezone used to enter it', () => {
    const instants = possibleSchedulingInstants({ date: '2026-12-07', time: '16:00' }, 'Australia/Brisbane');
    expect(instants).toEqual(['2026-12-07T06:00:00.000Z']);

    const sydney = wallTimeOf(instants[0], 'Australia/Sydney');
    expect(sydney).toEqual({ date: '2026-12-07', time: '17:00' });
    expect(possibleSchedulingInstants(sydney, 'Australia/Sydney')).toEqual(instants);
  });

  it('represents different dates for the same appointment across midnight', () => {
    expect(wallTimeOf('2026-12-07T14:00:00Z', 'Australia/Adelaide'))
      .toEqual({ date: '2026-12-08', time: '00:30' });
    expect(wallTimeOf('2026-12-07T14:00:00Z', 'Europe/London'))
      .toEqual({ date: '2026-12-07', time: '14:00' });
  });

  it('surfaces skipped and repeated clock times for daylight saving', () => {
    expect(possibleSchedulingInstants({ date: '2026-10-04', time: '02:30' }, 'Australia/Adelaide')).toEqual([]);
    expect(possibleSchedulingInstants({ date: '2026-04-05', time: '02:30' }, 'Australia/Adelaide'))
      .toEqual(['2026-04-04T16:00:00.000Z', '2026-04-04T17:00:00.000Z']);
  });
});
