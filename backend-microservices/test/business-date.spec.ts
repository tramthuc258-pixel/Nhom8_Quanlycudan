import {businessDate} from '../libs/common/src/business-date';

describe('Vietnam business calendar boundaries', () => {
  test.each([
    ['2026-11-23T16:59:59Z', '2026-11-23'],
    ['2026-11-23T17:00:00Z', '2026-11-24'],
    ['2026-11-23T23:59:59Z', '2026-11-24'],
    ['2026-11-24T10:00:00Z', '2026-11-24'],
    ['2026-12-31T17:00:00Z', '2027-01-01'],
  ])('uses the local calendar at %s', (instant, expected) => {
    expect(businessDate(new Date(instant)).toISOString()).toBe(expected+'T00:00:00.000Z');
  });
});
