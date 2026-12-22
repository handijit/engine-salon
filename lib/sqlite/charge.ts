/** What the loan is worth paid back by `parts`, one a month, at a monthly rate. */
const worthAt = (parts: readonly number[], monthly: number): number =>
  parts.reduce(
    (sum, part, index) => sum + part / (1 + monthly) ** (index + 1),
    0
  );

/**
 * The yearly rate of an instalment plan in hundredths of a percent: twelve times the monthly rate
 * at which the parts are worth `principal` (Taksitle Satış Yön. art. 6/1-ı). None without a charge.
 */
const yearlyRate = (principal: number, parts: readonly number[]): number => {
  const total = parts.reduce((sum, part) => sum + part, 0);
  if (total <= principal || principal <= 0) return 0;
  let low = 0;
  let high = 10;
  for (let round = 0; round < 60; round += 1) {
    const middle = (low + high) / 2;
    if (worthAt(parts, middle) > principal) low = middle;
    else high = middle;
  }
  return Math.round(low * 12 * 10_000);
};

export { yearlyRate };
