import { RecurringInstance } from '../../core/models/lunchmoney.types';
import {
  filterPendingInstances,
  getRecurringDate,
  isRecurringInstancePending,
  hasFoundTransactionForOccurrence,
} from './recurring.util';
import { toIsoDate } from './date.util';

describe('getRecurringDate', () => {
  const windowStart = '2025-10-01';
  const windowEnd = '2025-10-31';
  const referenceDate = new Date('2025-10-12T00:00:00.000Z');

  it('returns the next occurrence when it falls inside the window', () => {
    const result = getRecurringDate(
      {
        next_occurrence: '2025-10-15T00:00:00.000Z',
        anchor_date: '2025-10-15',
        start_date: '2020-01-15',
        cadence: 'monthly',
      },
      { windowStart, windowEnd, referenceDate }
    );

    expect(result?.toISOString()).toBe('2025-10-15T00:00:00.000Z');
  });

  it('returns null when the next occurrence lands after the window', () => {
    const result = getRecurringDate(
      {
        next_occurrence: '2025-11-01T00:00:00.000Z',
        anchor_date: '2025-11-01',
        start_date: '2020-01-01',
        cadence: 'monthly',
      },
      { windowStart, windowEnd, referenceDate }
    );

    expect(result).toBeNull();
  });

  it('projects forward when the stored occurrence is before the window', () => {
    const result = getRecurringDate(
      {
        next_occurrence: '2025-09-01T00:00:00.000Z',
        anchor_date: '2025-09-01',
        start_date: '2020-01-01',
        cadence: 'monthly',
      },
      { windowStart, windowEnd, referenceDate }
    );

    expect(result?.toISOString()).toBe('2025-10-01T00:00:00.000Z');
  });

  it('returns null when the occurrence is before the reference day', () => {
    const result = getRecurringDate(
      {
        next_occurrence: '2025-10-06T00:00:00.000Z',
        anchor_date: '2025-10-06',
        start_date: '2020-01-01',
        cadence: 'monthly',
      },
      { windowStart, windowEnd, referenceDate }
    );

    expect(result?.toISOString()).toBe('2025-10-06T00:00:00.000Z');
  });
});

describe('isRecurringInstancePending', () => {
  const baseExpense = {
    start_date: '2024-01-01',
    end_date: null,
    cadence: 'monthly',
    payee: 'Sample',
    amount: '100.00',
    to_base: 100,
    currency: 'USD',
    description: null,
    anchor_date: '15',
    next_occurrence: '2025-10-15',
    category_id: 1,
    status: 'reviewed' as const,
  };

  it('returns true for suggested instances', () => {
    const instance: RecurringInstance = {
      expense: {
        ...baseExpense,
        id: 42,
        type: 'suggested',
      },
      occurrenceDate: new Date('2025-10-15T00:00:00.000Z'),
    };

    expect(
      isRecurringInstancePending(instance, {
        referenceDate: new Date('2025-10-10T00:00:00.000Z'),
      })
    ).toBe(true);
  });

  it('returns false for cleared instances when already occurred', () => {
    const instance: RecurringInstance = {
      expense: {
        ...baseExpense,
        id: 99,
        type: 'cleared',
      },
      occurrenceDate: new Date('2025-10-10T00:00:00.000Z'),
    };

    expect(
      isRecurringInstancePending(instance, {
        referenceDate: new Date('2025-10-20T00:00:00.000Z'),
      })
    ).toBe(false);
  });

  it('keeps cleared instances within the window when past allowance is enabled', () => {
    const instance: RecurringInstance = {
      expense: {
        ...baseExpense,
        id: 123,
        type: 'cleared',
      },
      occurrenceDate: new Date('2025-10-10T00:00:00.000Z'),
    };

    expect(
      isRecurringInstancePending(instance, {
        referenceDate: new Date('2025-10-20T00:00:00.000Z'),
        includePastOccurrences: true,
        windowStart: new Date('2025-10-01T00:00:00.000Z'),
        windowEnd: new Date('2025-10-31T23:59:59.000Z'),
      })
    ).toBe(true);
  });

  it('keeps cleared instances that are still upcoming', () => {
    const instance: RecurringInstance = {
      expense: {
        ...baseExpense,
        id: 77,
        type: 'cleared',
      },
      occurrenceDate: new Date('2025-10-25T00:00:00.000Z'),
    };

    expect(
      isRecurringInstancePending(instance, {
        referenceDate: new Date('2025-10-20T00:00:00.000Z'),
      })
    ).toBe(true);
  });

  it('treats unexpected statuses defensively as pending', () => {
    const instance = {
      expense: {
        ...baseExpense,
        id: 100,
        type: 'ignored',
      },
      occurrenceDate: new Date('2025-10-20T00:00:00.000Z'),
    } as unknown as RecurringInstance;

    expect(
      isRecurringInstancePending(instance, {
        referenceDate: new Date('2025-10-10T00:00:00.000Z'),
      })
    ).toBe(true);
  });

  it('detects found transactions near the occurrence date', () => {
    const instance: RecurringInstance = {
      expense: {
        ...baseExpense,
        id: 888,
        type: 'cleared',
        found_transactions: [
          { date: '2025-10-06', transaction_id: 123 },
          { date: '2025-10-20', transaction_id: 456 },
        ],
      },
      occurrenceDate: new Date('2025-10-05T00:00:00.000Z'),
    };

    expect(
      hasFoundTransactionForOccurrence(instance, { toleranceDays: 3 })
    ).toBe(true);
    expect(
      hasFoundTransactionForOccurrence(instance, { toleranceDays: 0 })
    ).toBe(false);
  });
});

describe('getRecurringDate projection', () => {
  const october = { windowStart: '2025-10-01', windowEnd: '2025-10-31' };
  const dateOf = (
    expense: Partial<Parameters<typeof getRecurringDate>[0]>,
    options: Parameters<typeof getRecurringDate>[1] = october
  ): string | null => {
    const result = getRecurringDate(
      { start_date: null, cadence: '1 month', ...expense },
      options
    );
    return result ? toIsoDate(result) : null;
  };

  it.each([
    ['1 week', '2025-09-03', '2025-10-01'],
    ['2 week', '2025-09-05', '2025-10-03'],
    ['biweekly', '2025-09-05', '2025-10-03'],
    ['3 day', '2025-09-28', '2025-10-01'],
    ['daily', '2025-09-28', '2025-10-01'],
    ['1 month', '2025-08-20', '2025-10-20'],
    ['every other month', '2025-06-20', '2025-10-20'],
    ['bimonthly', '2025-06-20', '2025-10-20'],
    ['semimonthly', '2025-09-10', '2025-10-10'],
    ['quarterly', '2025-04-20', '2025-10-20'],
    ['1 year', '2024-10-20', '2025-10-20'],
    ['annually', '2023-10-20', '2025-10-20'],
  ])('projects a %s cadence into the window', (cadence, start, expected) => {
    expect(dateOf({ cadence, start_date: start })).toBe(expected);
  });

  it('projects weekly items that started years ago', () => {
    // 2020-01-20 was a Monday; the first Monday of October 2025 is the 6th.
    expect(dateOf({ cadence: '1 week', start_date: '2020-01-20' })).toBe(
      '2025-10-06'
    );
  });

  it('keeps month-end anchors on the last day of shorter months', () => {
    const anchor = { cadence: '1 month', start_date: '2025-01-31' };

    expect(
      dateOf(anchor, { windowStart: '2025-02-01', windowEnd: '2025-02-28' })
    ).toBe('2025-02-28');
    expect(
      dateOf(anchor, { windowStart: '2025-04-01', windowEnd: '2025-04-30' })
    ).toBe('2025-04-30');
  });

  it('has no occurrence in a month its cadence skips', () => {
    expect(dateOf({ cadence: '1 year', anchor_date: '2025-03-15' })).toBeNull();
    expect(dateOf({ cadence: '2 month', start_date: '2025-09-20' })).toBeNull();
  });

  it('aligns an unrecognised cadence to the same day of the window month', () => {
    expect(dateOf({ cadence: 'whenever', start_date: '2025-07-31' })).toBe(
      '2025-10-31'
    );
    expect(dateOf({ cadence: '', start_date: '2025-07-12' })).toBe(
      '2025-10-12'
    );
  });

  it('prefers next occurrence, then billing, anchor and start dates', () => {
    expect(
      dateOf({
        next_occurrence: '2025-10-03',
        billing_date: '2025-10-04',
        anchor_date: '2025-10-05',
        start_date: '2025-10-06',
      })
    ).toBe('2025-10-03');
    expect(
      dateOf({
        billing_date: '2025-10-04',
        anchor_date: '2025-10-05',
        start_date: '2025-10-06',
      })
    ).toBe('2025-10-04');
    expect(
      dateOf({ anchor_date: '2025-10-05', start_date: '2025-10-06' })
    ).toBe('2025-10-05');
    expect(dateOf({})).toBeNull();
  });

  it('returns the stored date when no window is given', () => {
    expect(dateOf({ start_date: '2019-05-05' }, {})).toBe('2019-05-05');
  });

  describe('with a reference date', () => {
    const referenceDate = new Date(2025, 9, 15);

    it('moves a weekly occurrence to the next one on or after the reference', () => {
      expect(
        dateOf(
          { cadence: '1 week', next_occurrence: '2025-10-01' },
          { ...october, referenceDate }
        )
      ).toBe('2025-10-15');
    });

    it('keeps the occurrence when the next one is past the window', () => {
      expect(
        dateOf(
          { cadence: '1 month', next_occurrence: '2025-10-01' },
          { ...october, referenceDate }
        )
      ).toBe('2025-10-01');
    });

    it('drops a past occurrence without a cadence', () => {
      expect(
        dateOf(
          { cadence: 'whenever', next_occurrence: '2025-10-01' },
          { ...october, referenceDate }
        )
      ).toBeNull();
    });

    it('keeps an occurrence moved into the window without a cadence', () => {
      expect(
        dateOf(
          { cadence: 'whenever', start_date: '2025-09-02' },
          { ...october, referenceDate }
        )
      ).toBe('2025-10-02');
    });

    it('projects without a window', () => {
      expect(
        dateOf(
          { cadence: '1 week', start_date: '2025-10-01' },
          { referenceDate }
        )
      ).toBe('2025-10-15');
    });
  });
});

describe('pending and paid recurring instances', () => {
  const instance = (
    overrides: Partial<RecurringInstance['expense']>,
    occurrenceDate: Date
  ): RecurringInstance => ({
    expense: {
      id: 1,
      start_date: null,
      end_date: null,
      cadence: '1 month',
      status: 'reviewed',
      payee: 'Gym',
      amount: '25',
      to_base: 25,
      currency: 'USD',
      description: null,
      anchor_date: null,
      type: 'cleared',
      category_id: 1,
      ...overrides,
    },
    occurrenceDate,
  });

  it('compares against today when no reference date is given', () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    expect(isRecurringInstancePending(instance({}, yesterday))).toBe(false);
    expect(isRecurringInstancePending(instance({}, tomorrow))).toBe(true);
  });

  it('does not keep past occurrences outside the window', () => {
    const septemberOccurrence = instance({}, new Date(2025, 8, 10));

    expect(
      isRecurringInstancePending(septemberOccurrence, {
        referenceDate: new Date(2025, 9, 20),
        includePastOccurrences: true,
        windowStart: new Date(2025, 9, 1),
        windowEnd: new Date(2025, 9, 31),
      })
    ).toBe(false);
  });

  it('filters instances using the window range', () => {
    const upcoming = instance({ id: 1 }, new Date(2025, 9, 25));
    const past = instance({ id: 2 }, new Date(2025, 9, 5));

    expect(
      filterPendingInstances([upcoming, past], {
        referenceDate: new Date(2025, 9, 20),
        windowRange: {
          start: new Date(2025, 9, 1),
          end: new Date(2025, 9, 31),
        },
      })
    ).toEqual([upcoming]);
    // Suggested items stay pending whatever today's date is.
    const suggested = instance({ type: 'suggested' }, new Date(2020, 0, 1));
    expect(filterPendingInstances([suggested])).toEqual([suggested]);
  });

  it('ignores found transactions without a usable date', () => {
    const paid = instance(
      { found_transactions: [{ date: 'not a date', transaction_id: 1 }] },
      new Date(2025, 9, 5)
    );

    expect(hasFoundTransactionForOccurrence(paid)).toBe(false);
    const unpaid = instance({}, new Date(2025, 9, 5));
    expect(hasFoundTransactionForOccurrence(unpaid)).toBe(false);
  });

  it('uses a one-week tolerance by default', () => {
    const paid = instance(
      { found_transactions: [{ date: '2025-10-11', transaction_id: 1 }] },
      new Date(2025, 9, 5)
    );

    expect(hasFoundTransactionForOccurrence(paid)).toBe(true);
    expect(hasFoundTransactionForOccurrence(paid, { toleranceDays: -3 })).toBe(
      false
    );
  });
});
