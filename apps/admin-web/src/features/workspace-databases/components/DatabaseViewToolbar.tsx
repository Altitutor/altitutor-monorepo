'use client';

import { Button, DataTableToolbar, ToolbarViewsProvider, type ToolbarViewsService } from '@altitutor/ui';
import { getViewSettings, type DisplaySettings } from '@altitutor/shared';
import { AdminViewDialog } from '@/features/quick-filters/components/ToolbarViewsService';
import { workspaceDatabasePageSize, type WorkspaceDatabaseField, type WorkspaceDatabaseView } from '../contract';
import { databaseDisplaySettings, databaseLegacyFilterDefinition, databaseViewFromDisplay, emptyDatabaseView, toolbarDatabaseView } from '../view-settings';

type DatabaseViewToolbarProps = {
  databaseId: string;
  selectedViewId: string | null;
  views: WorkspaceDatabaseView[];
  settings: DisplaySettings;
  fields: WorkspaceDatabaseField[];
  search: string;
  mutable: boolean;
  schemaRevision: number;
  trash: boolean;
  loading: boolean;
  onView: (id: string | null) => void;
  onSettings: (settings: DisplaySettings) => void;
  onSearch: (search: string) => void;
  saveView: (view: WorkspaceDatabaseView, isNew: boolean, expectedRevision: number) => Promise<void>;
  removeView: (viewId: string, expectedRevision: number) => Promise<void>;
  onTrash: () => void;
};

export function DatabaseViewToolbar({
  databaseId, selectedViewId, views, settings, fields, search, mutable, schemaRevision, trash, loading,
  onView, onSettings, onSearch, saveView, removeView, onTrash,
}: DatabaseViewToolbarProps) {
  const target = `workspace-database:${databaseId}`;
  const defaultView = { id: `builtin:${target}:default`, name: 'All records', config: emptyDatabaseView };
  const quickFilters = [defaultView, ...views].map((view) => toolbarDatabaseView(view, target, fields));
  const columns = fields.map(({ id, name }) => ({ key: id, label: name, visibleByDefault: true }));
  const boardFields = fields.filter(({ type }) => type === 'select');
  const timelineFields = fields.filter(({ type }) => type === 'date');
  const layouts = [
    { value: 'table', label: 'Table' },
    ...(boardFields.length ? [{ value: 'board', label: 'Board' }] : []),
    ...(timelineFields.length ? [{ value: 'timeline', label: 'Timeline' }] : []),
  ];
  const layout = settings.layout ?? 'table';
  const defaults = databaseDisplaySettings(emptyDatabaseView, fields);
  const config = databaseViewFromDisplay(settings, fields);

  const service: ToolbarViewsService = {
    Dialog: AdminViewDialog,
    userId: null,
    sharedViewsOnly: true,
    disabled: !mutable,
    revision: schemaRevision,
    async save(view, expectedRevision) {
      if (!mutable) throw new Error('Wait for the database to finish saving.');
      const draft = getViewSettings(view.config);
      if (!draft) throw new Error('Choose valid settings for the view.');
      const saved = { id: view.id ?? crypto.randomUUID(), name: view.name, config: databaseViewFromDisplay(draft, fields) };
      await saveView(saved, !view.id, expectedRevision ?? schemaRevision);
      return toolbarDatabaseView(saved, target, fields);
    },
    async remove(id, _view, expectedRevision) {
      if (!mutable) throw new Error('Wait for the database to finish saving.');
      await removeView(id, expectedRevision ?? schemaRevision);
    },
  };

  return (
    <ToolbarViewsProvider value={trash ? null : service}>
      <div className="flex shrink-0 items-center gap-2 border-b px-3">
        {trash && <span className="shrink-0 text-sm font-medium">Trashed records</span>}
        <DataTableToolbar
          key={databaseId}
          compact
          hideViews={trash}
          viewTarget={trash ? undefined : target}
          autoApplyDefaultView={false}
          defaultViewSettings={defaults}
          state={{
            search,
            filters: settings.filters,
            sortBy: settings.sortBy,
            sortDirection: settings.sortDirection,
            groupBy: settings.groupBy,
            visibleColumns: settings.visibleColumns,
            columnsConfigured: true,
            page: 1,
            pageSize: workspaceDatabasePageSize,
          }}
          quickFilters={trash ? [] : quickFilters}
          activeViewId={selectedViewId ?? defaultView.id}
          onQuickFilterApply={() => {}}
          onSavedViewApply={(view) => onView(view.id === defaultView.id ? null : view.id)}
          onSearchChange={onSearch}
          onFiltersChange={(filters) => onSettings({ ...settings, filters })}
          onSortChange={(sortBy, sortDirection) => onSettings({ ...settings, sortBy, sortDirection })}
          onGroupByChange={(groupBy) => onSettings({ ...settings, groupBy })}
          onVisibleColumnsChange={(visibleColumns) => onSettings({ ...settings, visibleColumns })}
          onReset={() => onSettings(defaults)}
          conditionFilters={trash ? undefined : {
            label: 'Columns',
            fields: fields.map((field) => {
              const options = field.type === 'checkbox' ? ['true', 'false'] : field.options;
              const choice = ['select', 'multiselect', 'checkbox'].includes(field.type);
              return {
                key: field.id,
                label: field.name,
                type: choice ? 'choice' : 'text',
                options: choice ? options.map((value) => ({
                  value, label: field.type === 'checkbox' ? (value === 'true' ? 'Checked' : 'Unchecked') : value,
                })) : undefined,
              };
            }),
            value: settings.conditions ?? [],
            onChange: (conditions) => onSettings({ ...settings, conditions }),
          }}
          filterDefinitions={trash ? [] : databaseLegacyFilterDefinition(config, fields)}
          view={trash ? undefined : {
            value: layout,
            options: layouts,
            onChange: (next) => onSettings({
              ...settings, layout: next,
              groupBy: next === 'board' ? boardFields[0]?.id ?? null : next === 'timeline' ? timelineFields[0]?.id ?? null : null,
            }),
          }}
          sortOptions={trash ? [] : columns}
          groupByRequiredForLayout={(selectedLayout) => selectedLayout === "board" || selectedLayout === "timeline"}
          groupByOptionsForLayout={trash ? undefined : (selectedLayout) => {
            if (selectedLayout === 'board') return columns.filter(({ key }) => boardFields.some(({ id }) => id === key));
            if (selectedLayout === 'timeline') return columns.filter(({ key }) => timelineFields.some(({ id }) => id === key));
            return columns;
          }}
          columnDefinitions={trash ? [] : columns}
          columnHeading="Show properties"
          allowEmptyColumns
          searchPlaceholder="Search records…"
          isLoading={loading}
        />
        {trash && <Button type="button" variant="ghost" size="sm" className="shrink-0" onClick={onTrash}>Back to records</Button>}
      </div>
    </ToolbarViewsProvider>
  );
}
