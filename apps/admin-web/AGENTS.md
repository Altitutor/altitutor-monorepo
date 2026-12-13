# Admin-web UI patterns

- Before building UI, look for existing `@altitutor/ui` components. Prefer
  [`SearchableSelect`](../../packages/ui/src/components/searchable-select.tsx) or
  [`SearchableSelectInline`](../../packages/ui/src/components/searchable-select-inline.tsx)
  for dropdowns; use a native select when explicitly required by the product.
- For selected menu and list items, use the shared
  [menu styles](../../packages/ui/src/lib/styles.ts) or `bg-muted`, rather than
  introducing a saturated blue selected state. Preserve the intentional navy
  light-mode and light-blue dark-mode primary theme accents. See the shared
  [toolbar control styles](../../packages/ui/src/lib/toolbar-control-styles.ts).
- Keep surface nesting shallow: add a card only when it establishes a distinct
  task or region, rather than placing cards inside cards repeatedly.
- Start data-heavy lists with the existing toolbar/views plus table pattern;
  explain deviations. See the [parents table](src/features/parents/components/ParentsTable.tsx)
  and [UCAT free-tier students table](src/features/ucat-free-tier/components/UcatFreeTierStudentsTable.tsx).
  The latter combines `DataTableToolbar`, `useDataTable`, table primitives and
  `SearchableSelect`; the [quick filters table](src/features/quick-filters/components/QuickFiltersTable.tsx)
  is another table and select reference.
- In the implementation summary, cite a shared component and a reference screen
  used for the change.

## UI review checklist

- [ ] Reused shared primitives where appropriate.
- [ ] Selected states follow the muted pattern and preserve theme accents.
- [ ] No unnecessary nested cards.
- [ ] Lists follow toolbar/views plus table, or the deviation is explained.
- [ ] Checked the affected UI in light and dark modes.
