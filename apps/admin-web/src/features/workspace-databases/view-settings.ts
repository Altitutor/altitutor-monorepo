import type { DisplaySettings, SavedView } from '@altitutor/shared';
import { encodeViewConfig } from '@altitutor/shared';
import { databaseViewConfig, type DatabaseViewConfig, type WorkspaceDatabaseField, type WorkspaceDatabaseView } from './contract';

export const emptyDatabaseView: DatabaseViewConfig = { sort: null, filter: null };
const legacyFilterKey = 'previousFilter';

export function databaseDisplaySettings(config: DatabaseViewConfig, fields: WorkspaceDatabaseField[]): DisplaySettings {
  const fieldIds = new Map(fields.map(({ id }) => [id.toLowerCase(), id]));
  const knownId = (id: string | null | undefined) => id ? fieldIds.get(id.toLowerCase()) : undefined;
  const hasField = (id: string | null | undefined) => !!knownId(id);
  const layout = config.layout && (config.layout.type === 'table' || hasField(config.layout.fieldId))
    ? config.layout : { type: 'table' as const };
  return {
    layout: layout.type,
    groupBy: layout.type === 'table'
      ? (knownId(config.groupBy) ?? null)
      : knownId(layout.fieldId) ?? null,
    filters: config.filter && hasField(config.filter.fieldId) ? { [legacyFilterKey]: [config.filter] } : {},
    sortBy: knownId(config.sort?.fieldId) ?? null,
    sortDirection: config.sort?.direction ?? 'asc',
    visibleColumns: config.visibleColumns?.flatMap((id) => knownId(id) ?? []) ?? fields.map(({ id }) => id),
    conditions: config.conditions?.flatMap((condition) => {
      const fieldKey = knownId(condition.fieldKey);
      return fieldKey ? [{ ...condition, fieldKey }] : [];
    }) ?? [],
  };
}

export function databaseViewFromDisplay(settings: DisplaySettings, fields: WorkspaceDatabaseField[]): DatabaseViewConfig {
  const layout = settings.layout === 'board' || settings.layout === 'timeline' ? settings.layout : 'table';
  const formatField = layout === 'table' ? undefined : fields.find((field) => field.id === settings.groupBy
    && field.type === (layout === 'board' ? 'select' : 'date'))
    ?? fields.find((field) => field.type === (layout === 'board' ? 'select' : 'date'));
  const legacy = databaseViewConfig.shape.filter.safeParse(settings.filters[legacyFilterKey]?.[0]);
  return {
    layout: formatField && layout !== 'table' ? { type: layout, fieldId: formatField.id } : { type: 'table' },
    groupBy: formatField?.id ?? settings.groupBy,
    sort: settings.sortBy ? { fieldId: settings.sortBy, direction: settings.sortDirection } : null,
    filter: legacy.data ?? null,
    visibleColumns: settings.visibleColumns,
    conditions: (settings.conditions ?? []).flatMap((condition) => {
      if (!fields.some((field) => field.id === condition.fieldKey)) return [];
      const values = condition.values.map((value) => value.trim()).filter(Boolean);
      return values.length ? [{ ...condition, values }] : [];
    }),
  };
}

export function toolbarDatabaseView(view: WorkspaceDatabaseView, target: string, fields: WorkspaceDatabaseField[]): SavedView {
  return {
    id: view.id,
    name: view.name,
    target_entity: target,
    user_id: null,
    created_at: '',
    updated_at: '',
    config: encodeViewConfig(databaseDisplaySettings(view.config, fields)),
  };
}

export function databaseLegacyFilterDefinition(config: DatabaseViewConfig, fields: WorkspaceDatabaseField[]) {
  if (!config.filter) return [];
  const field = fields.find(({ id }) => id === config.filter?.fieldId);
  if (!field) return [];
  return [{ key: legacyFilterKey, label: field.name, options: [{ label: 'Saved filter', value: config.filter }] }];
}
