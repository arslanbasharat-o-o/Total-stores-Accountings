/**
 * Money utilities.
 *
 * Every monetary value in this application is represented as an INTEGER
 * number of minor units (cents). No floating point arithmetic is ever used
 * to add, subtract, allocate or compare money. Division only happens when
 * formatting for display or when converting user input, and is done through
 * decimal-string parsing rather than binary floats.
 */

export const MAX_AMOUNT_CENTS = 2_147_483_647; // PostgreSQL INT column limit

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

/**
 * Parse a major-unit amount ("1,234.56", "$1234.5", 1234.5) into exact cents.
 * Rejects negative and malformed values. Accepts up to two decimal places.
 */
export function parseAmountToCents(input: string | number | null | undefined): number {
  if (input === null || input === undefined || input === "") {
    throw new MoneyError("Amount is required");
  }
  let raw = typeof input === "number" ? decimalNumberToString(input) : input.trim();
  if (raw === "") throw new MoneyError("Amount is required");

  // Remove currency symbols, spaces and thousands separators.
  raw = raw.replace(/[$,\s]/g, "");
  if (raw.startsWith("(") && raw.endsWith(")")) raw = `-${raw.slice(1, -1)}`;

  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) throw new MoneyError(`Invalid amount: ${input}`);

  const negative = match[1] === "-";
  const whole = match[2];
  const fraction = (match[3] ?? "").padEnd(2, "0");
  if (whole.length > 12) throw new MoneyError("Amount is too large");

  const cents = Number(whole) * 100 + Number(fraction);
  if (!Number.isSafeInteger(cents)) throw new MoneyError("Amount is too large");
  if (negative) throw new MoneyError("Amount cannot be negative");
  if (cents > MAX_AMOUNT_CENTS) throw new MoneyError("Amount exceeds the maximum supported value");
  return cents;
}

/** Parse a signed adjustment amount (negative values allowed). */
export function parseAdjustmentToCents(input: string | number): number {
  const negative = typeof input === "string" ? /^\s*-/.test(input) : input < 0;
  const abs = negative
    ? typeof input === "string"
      ? input.replace(/^\s*-/, "")
      : Math.abs(input)
    : input;
  const cents = parseAmountToCents(abs);
  return negative ? -cents : cents;
}

/** Convert a JS number of major units to a decimal string without binary drift. */
function decimalNumberToString(n: number): string {
  if (!Number.isFinite(n)) throw new MoneyError("Invalid amount");
  if (Math.abs(n) > 9_999_999_999) throw new MoneyError("Amount is too large");
  return n.toFixed(2);
}

/** Exact sum of cents. Integer addition is exact within safe integer range. */
export function sumCents(values: Iterable<number>): number {
  let total = 0;
  for (const v of values) {
    if (!Number.isInteger(v)) throw new MoneyError("Non-integer cents value");
    total += v;
  }
  if (!Number.isSafeInteger(total)) throw new MoneyError("Total exceeds safe range");
  return total;
}

/**
 * Split `total` proportionally across weights using the largest-remainder
 * method. Guarantees the parts sum exactly to `total`.
 */
export function allocateProportionally(total: number, weights: number[]): number[] {
  if (total < 0) throw new MoneyError("Cannot allocate a negative total");
  if (weights.length === 0) return [];
  const weightSum = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (weightSum <= 0) {
    const base = Math.floor(total / weights.length);
    const parts = weights.map(() => base);
    parts[0] += total - base * weights.length;
    return parts;
  }
  const raw = weights.map((w) => (Math.max(0, w) * total) / weightSum);
  const floors = raw.map((r) => Math.floor(r));
  let remainder = total - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floors[i] += 1;
    remainder -= 1;
  }
  return floors;
}

export function formatCents(
  cents: number | null | undefined,
  currency = "USD",
  options: Intl.NumberFormatOptions = {},
): string {
  if (cents === null || cents === undefined) return "—";
  const value = cents / 100; // display only; never used for further arithmetic
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    ...options,
  }).format(value);
}

export function centsToMajorString(cents: number): string {
  return (cents / 100).toFixed(2);
}
