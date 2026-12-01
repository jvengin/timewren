/** Percent change between the last two months of getMrrHistory. */
export function mrrMonthOverMonth(
  history: { mrr: number }[] | undefined,
): number | null {
  if (!history || history.length < 2) return null;
  const latest = history[history.length - 1]?.mrr ?? 0;
  const previous = history[history.length - 2]?.mrr ?? 0;
  if (previous > 0) return ((latest - previous) / previous) * 100;
  return latest > 0 ? 100 : null;
}
