import { RecurringInstance } from '../../core/models/lunchmoney.types';
import { getWindowRange, parseDateString, startOfDay } from './date.util';

export interface RecurringDateOptions {
  windowStart?: string;
  windowEnd?: string;
  referenceDate?: Date;
}

const parseDate = (value: string | null | undefined): Date | null => {
  return parseDateString(value);
};

const lastDayOfMonth = (date: Date): Date => {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0);
};

const alignToWindowMonth = (base: Date, windowStart: Date): Date => {
  const target = new Date(windowStart);
  const desiredDay = base.getDate();
  const lastDay = lastDayOfMonth(windowStart).getDate();

  target.setDate(Math.min(desiredDay, lastDay));
  target.setHours(
    base.getHours(),
    base.getMinutes(),
    base.getSeconds(),
    base.getMilliseconds()
  );

  return target;
};

interface Duration {
  years?: number;
  months?: number;
  weeks?: number;
  days?: number;
}

const getMonthDuration = (
  normalized: string,
  magnitude: number,
  hasNumber: boolean
): Duration | null => {
  if (!hasNumber) {
    if (normalized.includes('other') || normalized.includes('bi')) {
      return { months: 2 };
    }
    if (normalized.includes('semi') || normalized.includes('twice')) {
      return { days: 15 };
    }
  }
  return { months: magnitude };
};

const getWeekDuration = (
  normalized: string,
  magnitude: number,
  hasNumber: boolean
): Duration => {
  return { weeks: !hasNumber && normalized.includes('bi') ? 2 : magnitude };
};

const getDayDuration = (
  normalized: string,
  magnitude: number,
  hasNumber: boolean
): Duration => {
  return { days: !hasNumber && normalized.includes('bi') ? 2 : magnitude };
};

const getCadenceDuration = (
  cadence: string | null | undefined
): Duration | null => {
  if (!cadence) {
    return null;
  }

  const normalized = cadence.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  const numberMatch = /(\d+)/.exec(normalized);
  const magnitude = numberMatch ? Number(numberMatch[1]) || 1 : 1;
  const hasNumber = !!numberMatch;

  if (normalized.includes('quarter')) {
    return { months: magnitude * 3 };
  }

  if (normalized.includes('year') || normalized.includes('annual')) {
    return { years: magnitude };
  }

  if (normalized.includes('month')) {
    return getMonthDuration(normalized, magnitude, hasNumber);
  }

  if (normalized.includes('week')) {
    return getWeekDuration(normalized, magnitude, hasNumber);
  }

  if (normalized.includes('day') || normalized.includes('daily')) {
    return getDayDuration(normalized, magnitude, hasNumber);
  }

  return null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const durationInMonths = (duration: Duration): number =>
  (duration.years ?? 0) * 12 + (duration.months ?? 0);

const durationInDays = (duration: Duration): number =>
  (duration.weeks ?? 0) * 7 + (duration.days ?? 0);

/**
 * Adds `times` steps of `duration` to `date`. Months are clamped to their last
 * day, so a 31st anchor lands on Feb 28 rather than in March, and stepping
 * from the anchor each time avoids drifting to earlier days.
 */
const addDuration = (date: Date, duration: Duration, times = 1): Date => {
  const result = new Date(date);
  const months = durationInMonths(duration) * times;
  if (months) {
    const day = result.getDate();
    result.setDate(1);
    result.setMonth(result.getMonth() + months);
    result.setDate(Math.min(day, lastDayOfMonth(result).getDate()));
  }
  const days = durationInDays(duration) * times;
  if (days) {
    result.setDate(result.getDate() + days);
  }
  return result;
};

/**
 * How many whole steps fit between `from` and `target`, so projection can
 * start near the target instead of stepping from a years-old anchor.
 */
const stepsBetween = (from: Date, target: Date, duration: Duration): number => {
  const months = durationInMonths(duration);
  if (months > 0) {
    const elapsed =
      (target.getFullYear() - from.getFullYear()) * 12 +
      target.getMonth() -
      from.getMonth();
    return Math.max(0, Math.floor(elapsed / months) - 1);
  }
  const days = durationInDays(duration);
  if (days > 0) {
    const elapsed = Math.round(
      (startOfDay(target).getTime() - startOfDay(from).getTime()) / DAY_MS
    );
    return Math.max(0, Math.floor(elapsed / days) - 1);
  }
  return 0;
};

// Steps to take past the estimate before giving up.
const MAX_EXTRA_STEPS = 60;

const isWithinInterval = (
  date: Date,
  interval: { start: Date; end: Date }
): boolean => {
  const time = date.getTime();
  return time >= interval.start.getTime() && time <= interval.end.getTime();
};

const isBefore = (date: Date, dateToCompare: Date): boolean => {
  return date.getTime() < dateToCompare.getTime();
};

const isAfter = (date: Date, dateToCompare: Date): boolean => {
  return date.getTime() > dateToCompare.getTime();
};

const clampToWindow = (
  candidate: Date,
  windowStart: Date,
  windowEnd: Date
): boolean =>
  isWithinInterval(candidate, { start: windowStart, end: windowEnd });

interface AdjustmentResult {
  candidate: Date;
  adjusted: boolean;
}

const projectForwardWithCadence = (
  candidate: Date,
  cadenceDuration: Duration,
  targetDate: Date,
  windowStart?: Date,
  windowEnd?: Date
): Date | null => {
  let steps = stepsBetween(candidate, targetDate, cadenceDuration);
  const maxSteps = steps + MAX_EXTRA_STEPS;
  let projected = addDuration(candidate, cadenceDuration, steps);

  while (isBefore(projected, targetDate) && steps < maxSteps) {
    steps += 1;
    projected = addDuration(candidate, cadenceDuration, steps);
  }

  if (
    windowStart &&
    windowEnd &&
    !clampToWindow(projected, windowStart, windowEnd)
  ) {
    return null;
  }

  return projected;
};

const adjustCandidateToWindow = (
  candidate: Date,
  windowStart: Date,
  windowEnd: Date,
  cadenceDuration: Duration | null
): AdjustmentResult => {
  if (isAfter(candidate, windowEnd) || !isBefore(candidate, windowStart)) {
    return { candidate, adjusted: false };
  }

  let adjustedCandidate = candidate;
  let wasAdjusted = false;

  if (cadenceDuration) {
    const projected = projectForwardWithCadence(
      candidate,
      cadenceDuration,
      windowStart,
      windowStart,
      windowEnd
    );
    if (projected && clampToWindow(projected, windowStart, windowEnd)) {
      adjustedCandidate = projected;
      wasAdjusted = true;
    }
  }

  // Without a known cadence, assume it recurs monthly on the same day. With
  // one, a projection outside the window means no occurrence falls in it.
  if (
    !cadenceDuration &&
    !clampToWindow(adjustedCandidate, windowStart, windowEnd)
  ) {
    const aligned = alignToWindowMonth(candidate, windowStart);
    if (clampToWindow(aligned, windowStart, windowEnd)) {
      adjustedCandidate = aligned;
      wasAdjusted = true;
    }
  }

  return { candidate: adjustedCandidate, adjusted: wasAdjusted };
};

const adjustCandidateToReference = (
  candidate: Date,
  reference: Date,
  cadenceDuration: Duration | null,
  candidateAdjustedByWindow: boolean,
  windowStart?: Date,
  windowEnd?: Date
): Date | null => {
  const candidateStart = startOfDay(candidate);
  if (!isBefore(candidateStart, reference)) {
    return candidate;
  }

  if (!cadenceDuration) {
    return candidateAdjustedByWindow ? candidate : null;
  }

  let projected = candidate;
  let steps = 0;

  while (
    isBefore(startOfDay(projected), reference) &&
    steps < MAX_EXTRA_STEPS
  ) {
    steps += 1;
    const nextProjection = addDuration(candidate, cadenceDuration, steps);

    if (windowStart && windowEnd && isAfter(nextProjection, windowEnd)) {
      break;
    }

    projected = nextProjection;

    const isWithinWindow =
      !windowStart ||
      !windowEnd ||
      clampToWindow(projected, windowStart, windowEnd);
    const isNotBeforeReference = !isBefore(startOfDay(projected), reference);

    if (isWithinWindow && isNotBeforeReference) {
      return projected;
    }
  }

  return candidate;
};

/**
 * Returns the expected date for a recurring expense within a given window.
 *
 * Uses the first available date from the following priority order:
 * 1. next_occurrence
 * 2. billing_date
 * 3. anchor_date
 * 4. start_date
 *
 * @returns The calculated occurrence date, or null if:
 * - All date fields are null/undefined/invalid
 * - The calculated date falls outside the specified window
 */
export const getRecurringDate = (
  expense: {
    next_occurrence?: string | null;
    billing_date?: string | null;
    anchor_date?: string | null;
    start_date: string | null;
    cadence: string;
  },
  options?: RecurringDateOptions
): Date | null => {
  let candidate =
    parseDate(expense.next_occurrence) ??
    parseDate(expense.billing_date) ??
    parseDate(expense.anchor_date) ??
    parseDate(expense.start_date);

  if (!candidate) {
    return null;
  }

  const windowRange = getWindowRange(
    options?.windowStart ?? '',
    options?.windowEnd ?? ''
  );
  const windowStart = windowRange?.start ?? null;
  const windowEnd = windowRange?.end ?? null;
  const cadenceDuration = getCadenceDuration(expense.cadence);
  const reference = options?.referenceDate
    ? startOfDay(options.referenceDate)
    : null;

  let isCandidateAdjustedByWindow = false;

  if (windowStart && windowEnd) {
    if (isAfter(candidate, windowEnd)) {
      return null;
    }

    const adjustment = adjustCandidateToWindow(
      candidate,
      windowStart,
      windowEnd,
      cadenceDuration
    );
    candidate = adjustment.candidate;
    isCandidateAdjustedByWindow = adjustment.adjusted;

    if (!clampToWindow(candidate, windowStart, windowEnd)) {
      return null;
    }
  }

  if (reference) {
    const adjusted = adjustCandidateToReference(
      candidate,
      reference,
      cadenceDuration,
      isCandidateAdjustedByWindow,
      windowStart ?? undefined,
      windowEnd ?? undefined
    );
    if (!adjusted) {
      return null;
    }
    candidate = adjusted;
  }

  return candidate;
};

export interface RecurringPendingOptions {
  referenceDate?: Date;
  includePastOccurrences?: boolean;
  windowStart?: Date;
  windowEnd?: Date;
}

export const isRecurringInstancePending = (
  instance: RecurringInstance,
  options?: RecurringPendingOptions
): boolean => {
  const type = instance.expense.type.toLowerCase().trim();
  const occurrence = startOfDay(instance.occurrenceDate);
  const reference = startOfDay(options?.referenceDate ?? new Date());
  const windowStart = options?.windowStart ?? null;
  const windowEnd = options?.windowEnd ?? null;
  const isWithinWindow =
    !windowStart ||
    !windowEnd ||
    isWithinInterval(occurrence, {
      start: startOfDay(windowStart),
      end: startOfDay(windowEnd),
    });

  if (
    isWithinWindow &&
    (options?.includePastOccurrences ?? false) &&
    occurrence.getTime() <= reference.getTime()
  ) {
    return true;
  }

  if (type === 'cleared') {
    return occurrence.getTime() > reference.getTime();
  }
  return true;
};

export interface FoundTransactionOptions {
  toleranceDays?: number;
}

export const hasFoundTransactionForOccurrence = (
  instance: RecurringInstance,
  options: FoundTransactionOptions = {}
): boolean => {
  const found = instance.expense.found_transactions;
  if (!found || found.length === 0) {
    return false;
  }

  const toleranceDays = Math.max(0, options.toleranceDays ?? 7);
  const toleranceMs = toleranceDays * DAY_MS;
  const target = startOfDay(instance.occurrenceDate);

  return found.some(entry => {
    const entryDate = parseDate(entry.date);
    if (!entryDate) {
      return false;
    }
    const normalized = startOfDay(entryDate);
    const diff = Math.abs(normalized.getTime() - target.getTime());
    return diff <= toleranceMs;
  });
};

export interface WindowRangeConfig {
  start?: Date;
  end?: Date;
}

export interface FilterPendingOptions {
  referenceDate?: Date;
  windowRange?: WindowRangeConfig;
}

/**
 * Filters recurring instances to only those that are pending within the specified window.
 * This helper eliminates duplication of the common pattern:
 * ```
 * instances.filter(instance =>
 *   isRecurringInstancePending(instance, {
 *     referenceDate,
 *     windowStart: windowRange?.start,
 *     windowEnd: windowRange?.end,
 *   })
 * )
 * ```
 */
export const filterPendingInstances = (
  instances: RecurringInstance[],
  options: FilterPendingOptions = {}
): RecurringInstance[] => {
  return instances.filter(instance =>
    isRecurringInstancePending(instance, {
      referenceDate: options.referenceDate,
      windowStart: options.windowRange?.start,
      windowEnd: options.windowRange?.end,
    })
  );
};
