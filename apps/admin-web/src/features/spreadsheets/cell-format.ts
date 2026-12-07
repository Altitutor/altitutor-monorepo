export const workbookNumberFormats = [
  { id: 'general', label: 'Automatic', sample: '1234.5', pattern: 'General' },
  { id: 'number', label: 'Number', sample: '1,234.50', pattern: '#,##0.00' },
  { id: 'currency', label: 'Currency', sample: '$1,234.50', pattern: '"$"#,##0.00' },
  { id: 'accounting', label: 'Accounting', sample: '($1,234.50)', pattern: '"$"#,##0.00;("$"#,##0.00);"-"' },
  { id: 'percent', label: 'Percentage', sample: '12.50%', pattern: '0.00%' },
  { id: 'scientific', label: 'Scientific', sample: '1.23E+03', pattern: '0.00E+00' },
  { id: 'date', label: 'Date', sample: '03 Dec 2026', pattern: 'dd mmm yyyy' },
  { id: 'date-time', label: 'Date and time', sample: '03 Dec 2026 09:00', pattern: 'dd mmm yyyy hh:mm' },
  { id: 'time', label: 'Time', sample: '09:00:00', pattern: 'hh:mm:ss' },
  { id: 'duration', label: 'Duration', sample: '27:00:00', pattern: '[h]:mm:ss' },
  { id: 'text', label: 'Plain text', sample: '001234', pattern: '@' },
] as const;

type NumberFormat = (typeof workbookNumberFormats)[number]['id'];
export const workbookCustomNumberFormats = workbookNumberFormats
  .map(({ id }) => id).filter((id) => id !== 'general');

export const workbookCellColors = [
  { label: 'Grey', value: '#E5E7EB', ink: '#374151' },
  { label: 'Red', value: '#FECACA', ink: '#991B1B' },
  { label: 'Orange', value: '#FED7AA', ink: '#9A3412' },
  { label: 'Yellow', value: '#FEF08A', ink: '#854D0E' },
  { label: 'Green', value: '#BBF7D0', ink: '#166534' },
  { label: 'Blue', value: '#BFDBFE', ink: '#1E40AF' },
  { label: 'Purple', value: '#E9D5FF', ink: '#6B21A8' },
] as const;
export const workbookTextAlignments = ['left', 'center', 'right'] as const;
export const workbookTextStyles = ['bold', 'italic', 'underline', 'strike'] as const;

export type WorkbookCellFormat = {
  kind?: Exclude<NumberFormat, 'general'>;
  fill?: string;
  color?: string;
  align?: (typeof workbookTextAlignments)[number];
} & Partial<Record<(typeof workbookTextStyles)[number], true>>;

export const emptyCellFormat: WorkbookCellFormat = {};

export function patchCellFormat(previous: WorkbookCellFormat, patch: WorkbookCellFormat) {
  const next = { ...previous, ...patch };
  for (const name of Object.keys(next) as (keyof WorkbookCellFormat)[]) {
    if (next[name] === undefined) delete next[name];
  }
  return next;
}

export function formatsEqual(left: WorkbookCellFormat = emptyCellFormat, right: WorkbookCellFormat = emptyCellFormat) {
  return left.kind === right.kind && left.fill === right.fill && left.color === right.color && left.align === right.align
    && workbookTextStyles.every((key) => left[key] === right[key]);
}
