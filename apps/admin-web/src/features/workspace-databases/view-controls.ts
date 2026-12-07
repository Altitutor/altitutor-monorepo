import type { DatabaseViewConfig, DatabaseViewLayout } from './contract';

export function nextAvailableDatabaseName(label: string, names: string[]) {
  const taken = new Set(names.map((name) => name.toLowerCase()));
  let name = label;
  for (let index = 2; taken.has(name.toLowerCase()); index++) name = `${label} ${index}`;
  return name;
}

export function databaseLayoutConfig(layout: DatabaseViewLayout): DatabaseViewConfig {
  return { layout, sort: null, filter: null };
}
