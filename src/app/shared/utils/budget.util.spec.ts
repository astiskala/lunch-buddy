import { describe, it, expect } from 'vitest';
import {
  buildBudgetProgress,
  calculateBudgetStatus,
  mergeSummaryWithCategories,
  pickOccurrence,
  extractPeriods,
  rankBudgetProgress,
} from './budget.util';
import {
  BudgetProgress,
  BudgetSummaryItem,
  LunchMoneyCategory,
  SummaryCategoryOccurrence,
  SummaryResponse,
} from '../../core/models/lunchmoney.types';

describe('Budget Utilities', () => {
  describe('calculateBudgetStatus', () => {
    it('should return on-track if budget is 0 or negative', () => {
      expect(calculateBudgetStatus(100, 0, 0.5, false)).toBe('on-track');
      expect(calculateBudgetStatus(100, -10, 0.5, false)).toBe('on-track');
    });

    it('should calculate status for expenses correctly', () => {
      // Budget: 100. Progress through month: 50%.
      expect(calculateBudgetStatus(40, 100, 0.5, false)).toBe('on-track');
      expect(calculateBudgetStatus(60, 100, 0.5, false)).toBe('at-risk');
      expect(calculateBudgetStatus(110, 100, 0.5, false)).toBe('over');
    });

    it('should calculate status for income correctly', () => {
      // Budget: 1000. Progress through month: 50%.
      // Income is on-track when received amount meets expected progress.
      expect(calculateBudgetStatus(-600, 1000, 0.5, true)).toBe('on-track');
      expect(calculateBudgetStatus(-400, 1000, 0.5, true)).toBe('at-risk');
    });
  });

  describe('mergeSummaryWithCategories', () => {
    const mockCategories: LunchMoneyCategory[] = [
      {
        id: 1,
        name: 'Groceries',
        is_income: false,
        exclude_from_budget: false,
        exclude_from_totals: false,
        archived: false,
        updated_at: '',
        created_at: '',
        is_group: false,
        group_id: 10,
        description: null,
        archived_at: null,
        order: 1,
        collapsed: false,
      },
      {
        id: 10,
        name: 'Food',
        is_income: false,
        exclude_from_budget: false,
        exclude_from_totals: false,
        archived: false,
        updated_at: '',
        created_at: '',
        is_group: true,
        group_id: null,
        description: null,
        archived_at: null,
        order: 0,
        collapsed: false,
      },
    ];

    const mockSummary: SummaryResponse = {
      aligned: true,
      categories: [
        {
          category_id: 1,
          totals: {
            other_activity: 50,
            recurring_activity: 0,
            budgeted: 100,
            available: 50,
            recurring_remaining: 0,
            recurring_expected: 0,
          },
        },
      ],
    };

    it('should merge summary and category data', () => {
      const result = mergeSummaryWithCategories(mockSummary, mockCategories);

      expect(result).toHaveLength(2);

      const groceries = result.find(index => index.category_id === 1);
      expect(groceries?.category_name).toBe('Groceries');
      expect(groceries?.category_group_name).toBe('Food');
      expect(groceries?.totals.other_activity).toBe(50);

      const foodGroup = result.find(index => index.category_id === 10);
      expect(foodGroup?.is_group).toBe(true);
      expect(foodGroup?.totals.other_activity).toBe(0); // Default empty totals
    });

    it('should handle null summary or categories', () => {
      expect(mergeSummaryWithCategories(null, [])).toEqual([]);
      expect(mergeSummaryWithCategories(undefined, null)).toEqual([]);
    });

    it('should include categories not present in summary', () => {
      const result = mergeSummaryWithCategories(
        { aligned: true, categories: [] },
        mockCategories
      );
      expect(result).toHaveLength(2);
      expect(result.every(index => index.totals.other_activity === 0)).toBe(
        true
      );
    });
  });

  describe('pickOccurrence', () => {
    it('should pick current occurrence if available', () => {
      const occurrences: Partial<SummaryCategoryOccurrence>[] = [
        {
          current: false,
          start_date: '2025-01-01',
          end_date: '2025-01-31',
        },
        {
          current: true,
          start_date: '2025-02-01',
          end_date: '2025-02-28',
        },
      ];
      expect(
        pickOccurrence(occurrences as SummaryCategoryOccurrence[])?.start_date
      ).toBe('2025-02-01');
    });

    it('should pick first occurrence if no current', () => {
      const occurrences: Partial<SummaryCategoryOccurrence>[] = [
        {
          current: false,
          start_date: '2025-01-01',
          end_date: '2025-01-31',
        },
      ];
      expect(
        pickOccurrence(occurrences as SummaryCategoryOccurrence[])?.start_date
      ).toBe('2025-01-01');
    });

    it('should return undefined for empty or null input', () => {
      expect(pickOccurrence([])).toBeUndefined();
      expect(pickOccurrence()).toBeUndefined();
    });
  });

  describe('extractPeriods', () => {
    it('should return empty array for null/undefined summary', () => {
      expect(extractPeriods(null)).toEqual([]);
      expect(extractPeriods(undefined)).toEqual([]);
    });

    it('should return empty array when no category has multiple occurrences', () => {
      const summary: SummaryResponse = {
        aligned: true,
        categories: [
          {
            category_id: 1,
            totals: {
              other_activity: 0,
              recurring_activity: 0,
              budgeted: 100,
              available: 100,
              recurring_remaining: 0,
              recurring_expected: 0,
            },
            occurrences: [
              {
                current: true,
                start_date: '2025-10-01',
                end_date: '2025-10-31',
                other_activity: 0,
                recurring_activity: 0,
                budgeted: 100,
                budgeted_amount: '100.0000',
                budgeted_currency: 'usd',
                notes: null,
              },
            ],
          },
        ],
      };
      expect(extractPeriods(summary)).toEqual([]);
    });

    it('should extract periods from category with multiple occurrences', () => {
      const summary: SummaryResponse = {
        aligned: true,
        categories: [
          {
            category_id: 1,
            totals: {
              other_activity: 0,
              recurring_activity: 0,
              budgeted: 200,
              available: 200,
              recurring_remaining: 0,
              recurring_expected: 0,
            },
            occurrences: [
              {
                current: true,
                start_date: '2025-10-01',
                end_date: '2025-10-15',
                other_activity: 0,
                recurring_activity: 0,
                budgeted: 100,
                budgeted_amount: '100.0000',
                budgeted_currency: 'usd',
                notes: null,
              },
              {
                current: false,
                start_date: '2025-10-16',
                end_date: '2025-10-31',
                other_activity: 0,
                recurring_activity: 0,
                budgeted: 100,
                budgeted_amount: '100.0000',
                budgeted_currency: 'usd',
                notes: null,
              },
            ],
          },
        ],
      };

      const periods = extractPeriods(summary);
      expect(periods).toEqual([
        { startDate: '2025-10-01', endDate: '2025-10-15' },
        { startDate: '2025-10-16', endDate: '2025-10-31' },
      ]);
    });

    it('should ignore out-of-range and duplicate occurrences', () => {
      const summary: SummaryResponse = {
        aligned: true,
        categories: [
          {
            category_id: 1,
            totals: {
              other_activity: 0,
              recurring_activity: 0,
              budgeted: 200,
              available: 200,
              recurring_remaining: 0,
              recurring_expected: 0,
            },
            occurrences: [
              {
                current: false,
                in_range: false,
                start_date: '2025-09-15',
                end_date: '2025-09-30',
                other_activity: 0,
                recurring_activity: 0,
                budgeted: 100,
                budgeted_amount: '100.0000',
                budgeted_currency: 'usd',
                notes: null,
              },
              {
                current: true,
                in_range: true,
                start_date: '2025-10-01',
                end_date: '2025-10-14',
                other_activity: 0,
                recurring_activity: 0,
                budgeted: 100,
                budgeted_amount: '100.0000',
                budgeted_currency: 'usd',
                notes: null,
              },
              {
                current: false,
                in_range: true,
                start_date: '2025-10-15',
                end_date: '2025-10-31',
                other_activity: 0,
                recurring_activity: 0,
                budgeted: 100,
                budgeted_amount: '100.0000',
                budgeted_currency: 'usd',
                notes: null,
              },
              {
                current: false,
                in_range: true,
                start_date: '2025-10-15',
                end_date: '2025-10-31',
                other_activity: 0,
                recurring_activity: 0,
                budgeted: 100,
                budgeted_amount: '100.0000',
                budgeted_currency: 'usd',
                notes: null,
              },
            ],
          },
        ],
      };

      expect(extractPeriods(summary)).toEqual([
        { startDate: '2025-10-01', endDate: '2025-10-14' },
        { startDate: '2025-10-15', endDate: '2025-10-31' },
      ]);
    });

    it('should return empty array when categories have no occurrences', () => {
      const summary: SummaryResponse = {
        aligned: false,
        categories: [
          {
            category_id: 1,
            totals: {
              other_activity: 0,
              recurring_activity: 0,
              budgeted: null,
              available: null,
              recurring_remaining: 0,
              recurring_expected: 0,
            },
          },
        ],
      };
      expect(extractPeriods(summary)).toEqual([]);
    });
  });

  describe('calculateBudgetStatus edges', () => {
    it('treats spending exactly the budget as on track', () => {
      expect(calculateBudgetStatus(100, 100, 0.2, false)).toBe('on-track');
      expect(calculateBudgetStatus(100.4, 100, 0.2, false)).toBe('on-track');
    });

    it('clamps month progress to between 0 and 1', () => {
      expect(calculateBudgetStatus(90, 100, 5, false)).toBe('on-track');
      expect(calculateBudgetStatus(10, 100, -1, false)).toBe('at-risk');
      expect(calculateBudgetStatus(0, 1000, -1, true)).toBe('on-track');
    });

    it('counts refunds as nothing spent', () => {
      expect(calculateBudgetStatus(-50, 100, 0.5, false)).toBe('on-track');
    });
  });

  describe('mergeSummaryWithCategories without category metadata', () => {
    it('uses safe defaults for a summary category with no metadata', () => {
      const [item] = mergeSummaryWithCategories(
        {
          aligned: true,
          categories: [
            {
              category_id: 42,
              totals: {
                other_activity: 5,
                recurring_activity: 0,
                budgeted: null,
                available: null,
                recurring_remaining: 0,
                recurring_expected: 0,
              },
            },
          ],
        },
        []
      );

      expect(item).toMatchObject({
        category_id: 42,
        category_name: 'Uncategorized',
        category_group_name: null,
        group_id: null,
        is_group: false,
        is_income: false,
        exclude_from_budget: false,
        exclude_from_totals: false,
        order: null,
        archived: false,
      });
    });

    it('leaves the group name empty when the group is unknown', () => {
      const [item] = mergeSummaryWithCategories(
        { aligned: true, categories: [] },
        [
          {
            id: 1,
            name: 'Orphan',
            is_income: false,
            exclude_from_budget: false,
            exclude_from_totals: false,
            archived: false,
            updated_at: '',
            created_at: '',
            is_group: false,
            group_id: 99,
            description: null,
            archived_at: null,
            order: undefined as unknown as number,
            collapsed: false,
          },
        ]
      );

      expect(item?.category_group_name).toBeNull();
      expect(item?.order).toBeNull();
    });
  });

  describe('buildBudgetProgress', () => {
    const summary = (
      overrides: Partial<BudgetSummaryItem> = {}
    ): BudgetSummaryItem => ({
      category_id: 1,
      category_name: 'Caf&#233;',
      category_group_name: 'Food &amp; Drink',
      group_id: 10,
      is_group: false,
      is_income: false,
      exclude_from_budget: false,
      exclude_from_totals: false,
      order: 0,
      archived: false,
      totals: {
        other_activity: 30,
        recurring_activity: 20,
        budgeted: 200,
        available: null,
        recurring_remaining: 0,
        recurring_expected: 15,
      },
      ...overrides,
    });

    it('builds progress from totals when there is no occurrence', () => {
      const progress = buildBudgetProgress(summary(), '2025-10-01', 0.5);

      expect(progress).toMatchObject({
        categoryName: 'Café',
        categoryGroupName: 'Food & Drink',
        budgetAmount: 200,
        budgetCurrency: null,
        spent: 50,
        remaining: 150,
        numTransactions: 0,
        isAutomated: false,
        recurringTotal: 15,
        progressRatio: 0.25,
        status: 'on-track',
        monthKey: '2025-10-01',
      });
    });

    it('prefers the occurrence budget and caps progress at 100%', () => {
      const progress = buildBudgetProgress(
        summary({
          occurrence: {
            current: true,
            start_date: '2025-10-01',
            end_date: '2025-10-31',
            other_activity: 0,
            recurring_activity: 0,
            budgeted: 40,
            budgeted_amount: '40',
            budgeted_currency: 'EUR',
            notes: null,
            num_transactions: 3,
            is_automated: true,
          },
        }),
        '2025-10-01',
        0.5
      );

      expect(progress).toMatchObject({
        budgetAmount: 40,
        budgetCurrency: 'EUR',
        numTransactions: 3,
        isAutomated: true,
        progressRatio: 1,
        status: 'over',
      });
    });

    it('uses received amounts for income', () => {
      const progress = buildBudgetProgress(
        summary({
          is_income: true,
          totals: {
            other_activity: -500,
            recurring_activity: 0,
            budgeted: 1000,
            available: null,
            recurring_remaining: 0,
            recurring_expected: 0,
          },
        }),
        '2025-10-01',
        0.5
      );

      expect(progress.remaining).toBe(500);
      expect(progress.progressRatio).toBe(0.5);
    });

    it('has no progress without a budget', () => {
      const progress = buildBudgetProgress(
        summary({
          totals: { ...summary().totals, budgeted: null },
        }),
        '2025-10-01',
        0.5
      );

      expect(progress.budgetAmount).toBe(0);
      expect(progress.progressRatio).toBe(0);
    });
  });

  describe('rankBudgetProgress', () => {
    const item = (categoryId: number | null): BudgetProgress =>
      ({ categoryId }) as BudgetProgress;
    const ids = (items: BudgetProgress[]) =>
      items.map(entry => entry.categoryId);

    it('keeps API order without a custom order', () => {
      const items = [item(3), item(1)];
      const ranked = rankBudgetProgress(items);

      expect(ids(ranked)).toEqual([3, 1]);
      expect(ranked).not.toBe(items);
    });

    it('puts custom-ordered items first and keeps the rest in API order', () => {
      const items = [5, null, 2, 4, 1].map(id => item(id));

      expect(ids(rankBudgetProgress(items, [1, 2]))).toEqual([
        1,
        2,
        5,
        null,
        4,
      ]);
    });
  });
});
