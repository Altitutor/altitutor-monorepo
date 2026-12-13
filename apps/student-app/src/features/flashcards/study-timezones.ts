import type { SettingsDropdownProps } from '@/components/settings-dropdown';

const australianZones = [
  'Australia/Adelaide', 'Australia/Brisbane', 'Australia/Darwin', 'Australia/Hobart',
  'Australia/Melbourne', 'Australia/Perth', 'Australia/Sydney',
];
const fallbackZones = [
  ...australianZones, 'Pacific/Auckland', 'Asia/Singapore', 'Asia/Tokyo', 'Asia/Kolkata',
  'Europe/London', 'Europe/Paris', 'Africa/Johannesburg', 'America/New_York', 'America/Los_Angeles',
];

export function studyTimezoneLabel(value: string) {
  return value.replace(/_/g, ' ').replace(/\//g, ' / ');
}

export function studyTimezoneOptions(current: string, device: string | undefined): SettingsDropdownProps['options'] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] };
  const zones = new Set([current, device, 'UTC', ...australianZones, ...(intl.supportedValuesOf?.('timeZone') ?? fallbackZones)]);
  const options: SettingsDropdownProps['options'] = [];
  const groups = new Map<string, { id: string; title: string }[]>();
  if (device) options.push({ id: device, title: `Device timezone (${studyTimezoneLabel(device)})` });

  for (const zone of [...zones].filter((item): item is string => Boolean(item)).sort()) {
    if (zone === device) continue;
    const slash = zone.indexOf('/');
    if (slash === -1) {
      options.push({ id: zone, title: studyTimezoneLabel(zone) });
      continue;
    }
    const region = zone.slice(0, slash);
    const entries = groups.get(region) ?? [];
    entries.push({ id: zone, title: studyTimezoneLabel(zone.slice(slash + 1)) });
    groups.set(region, entries);
  }
  return [...options, ...[...groups].map(([title, choices]) => ({ title, options: choices }))];
}
