import { 
  format,
  addDays, 
  subDays, 
  startOfWeek, 
  endOfWeek
} from 'date-fns';
import { BUSINESS_TIMEZONE } from './session-format';
import { dateFilterBounds } from './filter-operators';
import { QuickFilterConfig } from '../types/quick-filters';

/**
 * Resolves dynamic placeholders in a quick filter configuration.
 * 
 * Supported placeholders:
 * - $ME$: Current user's ID
 * - Date placeholders resolve to YYYY-MM-DD values for from/to keys
 */
export function resolveQuickFilterPlaceholders(
  config: QuickFilterConfig,
  currentUserId?: string,
  timezone = BUSINESS_TIMEZONE,
): QuickFilterConfig {
  const resolved: QuickFilterConfig = {};
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date()).split("-").map(Number);
  const now = new Date(year, month - 1, day, 12);
  const mondayThisWeek = startOfWeek(now, { weekStartsOn: 1 });
  const sundayThisWeek = endOfWeek(now, { weekStartsOn: 1 });

  const formatDate = (date: Date) => format(date, 'yyyy-MM-dd');
  const isFromKey = (key: string) => key.toLowerCase() === 'from' || key.toLowerCase().endsWith('_from');
  const isToKey = (key: string) => key.toLowerCase() === 'to' || key.toLowerCase().endsWith('_to');

  for (const [key, values] of Object.entries(config)) {
    resolved[key] = values.map((val) => {
      if (typeof val !== 'string') return val;

      switch (val) {
        case '$ME$':
          return currentUserId || val;
        case '$TODAY$':
          return formatDate(now);
        case '$TOMORROW$':
          return formatDate(addDays(now, 1));
        case '$YESTERDAY$':
          return formatDate(subDays(now, 1));
        case '$FUTURE$':
          return isFromKey(key) ? formatDate(now) : val;
        case '$PAST$':
          return isToKey(key) ? formatDate(now) : val;
        case '$THIS_WEEK$':
          return isToKey(key) ? formatDate(sundayThisWeek) : formatDate(mondayThisWeek);
        case '$MONDAY_THIS_WEEK$':
          return formatDate(mondayThisWeek);
        case '$SUNDAY_THIS_WEEK$':
          return formatDate(sundayThisWeek);
        default: {
          const offset = /^\$TODAY([+-]\d{1,4})\$$/.exec(val);
          return offset && Math.abs(Number(offset[1])) <= 3650
            ? formatDate(addDays(now, Number(offset[1])))
            : val;
        }
      }
    });
  }

  for (const [key, values] of Object.entries(config)) {
    if (!key.endsWith('__relative')) continue;
    const marker = values[0];
    if (!marker || typeof marker !== "object") continue;
    const { token, fromKey, toKey, operator } = marker as Record<string, unknown>;
    if (typeof token !== "string" || typeof fromKey !== "string" || typeof toKey !== "string" || typeof operator !== "string") continue;
    const today = resolveQuickFilterPlaceholders({ from: [token] }, currentUserId, timezone).from[0];
    if (typeof today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(today)) continue;
    const range = operator === "between"
      ? { from: today, to: String(resolveQuickFilterPlaceholders({ to: [token] }, currentUserId, timezone).to[0]) }
      : dateFilterBounds(operator, today);
    const field = key.slice(0, -"__relative".length);
    const nested = resolved[field]?.[0];
    if (nested && typeof nested === "object" && "type" in nested && nested.type === "date_range") {
      resolved[field] = [{
        type: "date_range",
        ...(range.from ? { start: range.from } : {}),
        ...(range.to ? { end: range.to } : {}),
        ...(!range.to ? { operator: "gte" } : !range.from ? { operator: "lte" } : {}),
      }];
    } else {
      const hasAbsoluteDate = (bound: string) => {
        const value = config[bound]?.[0];
        return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
      };
      if (range.from) resolved[fromKey] = [range.from];
      else if (!hasAbsoluteDate(fromKey)) delete resolved[fromKey];
      if (range.to) resolved[toKey] = [range.to];
      else if (!hasAbsoluteDate(toKey)) delete resolved[toKey];
    }
  }
  return resolved;
}
