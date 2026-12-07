import { workbookLimits } from './types';

export function readDelimitedCells(text: string, delimiter: ',' | '\t') {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  let cells = 0;
  const source = text.replace(/^\uFEFF/, '');
  const supportsQuotes = delimiter === ',' || /[\t\r\n]/u.test(source);
  const fieldEnd = () => {
    row.push(field);
    field = '';
    closed = false;
    if (++cells > workbookLimits.cellsPerChange) {
      throw new Error(`Paste or import up to ${workbookLimits.cellsPerChange} cells at a time.`);
    }
  };
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else field += char;
      continue;
    }
    if (char === '\n' || char === '\r' || char === delimiter) {
      fieldEnd();
      if (char !== delimiter) {
        rows.push(row);
        row = [];
        if (char === '\r' && source[index + 1] === '\n') index += 1;
      }
    } else if (closed) {
      throw new Error('Check the quotes in your CSV or pasted cells.');
    } else if (char === '"' && !field && supportsQuotes) {
      quoted = true;
    } else field += char;
  }
  if (quoted) throw new Error('Check the quotes in your CSV or pasted cells.');
  if (row.length || field || closed || !rows.length) {
    fieldEnd();
    rows.push(row);
  }
  return rows;
}

export function workbookCsvField(value: string) {
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u.test(value.trim());
  const safe = !numeric && /^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(value) ? `'${value}` : value;
  return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function workbookTsvField(value: string, singleCell = false) {
  const needsQuotes = /[\t\r\n]/u.test(value) || (!singleCell && value.includes('"'));
  return needsQuotes ? `"${value.replaceAll('"', '""')}"` : value;
}
