/** Format the signed observation time relative to the browser clock. */
export function formatProofAge(
  timestamp: number,
  now = Date.now(),
  locale?: string,
): string {
  if (
    !Number.isSafeInteger(timestamp) ||
    !Number.isFinite(now) ||
    Math.abs(timestamp * 1000) > 8.64e15
  )
    return "Time unavailable";
  const seconds = (timestamp * 1000 - now) / 1000;
  const magnitude = Math.abs(seconds);
  const [unit, divisor]: [Intl.RelativeTimeFormatUnit, number] =
    magnitude < 60
      ? ["second", 1]
      : magnitude < 3600
        ? ["minute", 60]
        : magnitude < 86400
          ? ["hour", 3600]
          : magnitude < 604800
            ? ["day", 86400]
            : magnitude < 2629800
              ? ["week", 604800]
              : magnitude < 31557600
                ? ["month", 2629800]
                : ["year", 31557600];
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
    Math.round(seconds / divisor),
    unit,
  );
}
