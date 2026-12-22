import { resolveQuickFilterPlaceholders } from "@altitutor/shared";

/** Table dates use the device clock. Calendar dates use the calendar preference. */
export function sessionViewTimezone(layout: string | undefined, calendarTimezone: string) {
  return layout === "calendar"
    ? calendarTimezone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Refresh only bounds owned by relative date markers, retaining other absolute bounds. */
export function resolveSessionRelativeDates(filters: Record<string, unknown[]>, timezone: string) {
  let next = filters;
  for (const [key, values] of Object.entries(filters)) {
    if (!key.endsWith("__relative")) continue;
    const marker = values[0];
    if (!marker || typeof marker !== "object") continue;
    const { fromKey, toKey } = marker as Record<string, unknown>;
    const resolved = resolveQuickFilterPlaceholders({ [key]: values }, undefined, timezone);
    for (const bound of [fromKey, toKey]) {
      if (typeof bound !== "string" || !resolved[bound]) continue;
      if (JSON.stringify(next[bound]) === JSON.stringify(resolved[bound])) continue;
      if (next === filters) next = { ...filters };
      next[bound] = resolved[bound];
    }
  }
  return next;
}
