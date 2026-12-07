import type { Area, CompletionContext, Model, getTokens } from '@ironcalc/wasm';
import { workbookNumberFormats, type WorkbookCellFormat } from '../cell-format';
import { rangeBounds, type CellAddress, type CellRange } from '../selection';
import type { WorkbookFormulaCell, WorkbookFormulaOperation } from '../types';

export type FormulaWorkbook = {
  title: string;
  sheets: {
    id: string;
    name: string;
    cells: { row: number; column: number; input: string | null; format?: WorkbookCellFormat }[];
  }[];
};

export type WorkbookFill = { sheetId: string; source: CellRange; axis: 'row' | 'column'; to: number };

export type CalculatedCells = Record<string, Record<string, string>>;

type FormulaJob = { requestId: number; workbook: FormulaWorkbook };
type CalculationRequest = FormulaJob & { type: 'calculate' };
type StructureRequest = FormulaJob & { type: 'transform'; operation: WorkbookFormulaOperation };
type FillRequest = FormulaJob & { type: 'fill'; fill: WorkbookFill };
export type FormulaWorkerRequest = CalculationRequest | StructureRequest | FillRequest
  | { type: 'complete'; requestId: number; text: string; cursor: number };
export type FormulaWorkerResponse = { requestId: number } & (
  | { status: 'calculated'; cells: CalculatedCells }
  | { status: 'transformed'; formulas: WorkbookFormulaCell[] }
  | { status: 'filled'; cells: (CellAddress & { input: string | null })[] }
  | { status: 'completed'; context: CompletionContext }
  | { status: 'error' }
);

export function populateModel(
  model: Pick<Model, 'pauseEvaluation' | 'newSheet' | 'getWorksheetsProperties' | 'renameSheet' | 'setUserInput'>,
  workbook: FormulaWorkbook,
) {
  model.pauseEvaluation();
  workbook.sheets.forEach(({ name }, index) => {
    if (index) model.newSheet();
    if (model.getWorksheetsProperties()[index]?.name !== name) model.renameSheet(index, name);
  });
  workbook.sheets.forEach(({ cells }, sheet) => {
    for (const { row, column, input, format } of cells) {
      if (input !== null && input !== '') {
        model.setUserInput(sheet, row, column, format?.kind === 'text' && !input.startsWith("'") ? "'" + input : input);
      }
    }
  });
}

export function applyWorkbookFormatting(model: Pick<Model, 'updateRangeStyle'>, workbook: FormulaWorkbook) {
  workbook.sheets.forEach(({ cells }, sheet) => {
    for (const { row, column, format } of cells) {
      if (!format) continue;
      const area = { sheet, row, column, height: 1, width: 1 };
      const pattern = workbookNumberFormats.find(({ id }) => id === format.kind)?.pattern;
      if (pattern) model.updateRangeStyle(area, 'num_fmt', pattern);
      if (format.fill) model.updateRangeStyle(area, 'fill.color', format.fill);
      if (format.color) model.updateRangeStyle(area, 'font.color', format.color);
      if (format.align) model.updateRangeStyle(area, 'alignment.horizontal', format.align);
      if (format.bold) model.updateRangeStyle(area, 'font.b', 'true');
      if (format.italic) model.updateRangeStyle(area, 'font.i', 'true');
      if (format.underline) model.updateRangeStyle(area, 'font.u', 'true');
      if (format.strike) model.updateRangeStyle(area, 'font.strike', 'true');
    }
  });
}

export function calculateWorkbook(WorkbookModel: typeof Model, workbook: FormulaWorkbook): CalculatedCells {
  const model = new WorkbookModel(workbook.title, 'en', 'UTC', 'en');
  try {
    populateModel(model, workbook);
    applyWorkbookFormatting(model, workbook);
    model.resumeEvaluation();
    model.evaluate();

    return Object.fromEntries(workbook.sheets.map(({ id, cells }, sheet) => [
      id,
      Object.fromEntries(cells.flatMap(({ row, column, input }) => input === null || input === ''
        ? []
        : [[`${row}:${column}`, model.getFormattedCellValue(sheet, row, column)]])),
    ]));
  } finally {
    model.free();
  }
}

function removeSheetReferences(tokens: typeof getTokens, formula: string, removed: string) {
  const input = formula.slice(1);
  const characters = [...input]; // IronCalc token offsets are Unicode scalar positions.
  const target = removed.toLowerCase();
  let changed = false;
  for (const { token, start, end } of tokens(input).reverse()) {
    if (typeof token !== 'object') continue;
    const sheetName = 'Reference' in token ? token.Reference.sheet : 'Range' in token ? token.Range.sheet : undefined;
    if (sheetName?.toLowerCase() !== target) continue;
    characters.splice(start, end - start, '#REF!');
    changed = true;
  }
  return changed ? '=' + characters.join('') : formula;
}

export function transformWorkbookFormulas(
  WorkbookModel: typeof Model,
  tokens: typeof getTokens,
  workbook: FormulaWorkbook,
  operation: WorkbookFormulaOperation,
): WorkbookFormulaCell[] {
  const activeSheet = workbook.sheets.findIndex(({ id }) => id === operation.sheetId);
  if (activeSheet < 0) throw new Error('Sheet is no longer available.');
  if (operation.type === 'delete-sheet') {
    const removed = workbook.sheets[activeSheet].name;
    // The engine displays a missing tab as #REF!, but retains its original name in
    // the formula. Persist a real error so creating that name later cannot relink it.
    return workbook.sheets.flatMap(({ id, cells }, index) => index === activeSheet ? [] : cells.flatMap(({ row, column, input, format }) => {
      if (format?.kind === 'text' || !input?.startsWith('=')) return [];
      const rewritten = removeSheetReferences(tokens, input, removed);
      return rewritten === input ? [] : [{ sheetId: id, row, column, input: rewritten }];
    }));
  }
  const model = new WorkbookModel(workbook.title, 'en', 'UTC', 'en');
  try {
    populateModel(model, workbook);
    const before = workbook.sheets.flatMap(({ id, cells }, sheet) => cells.flatMap(({ row, column, input, format }) =>
      format?.kind !== 'text' && input?.startsWith('=') ? [{ sheetId: id, sheet, row, column, canonical: model.getCellContent(sheet, row, column) }] : [],
    ));
    if (operation.type === 'rename-sheet') model.renameSheet(activeSheet, operation.name);
    else if (operation.type === 'insert-axis') {
      if (operation.axis === 'row') model.insertRows(activeSheet, operation.at, operation.count);
      else model.insertColumns(activeSheet, operation.at, operation.count);
    } else if (operation.axis === 'row') model.deleteRows(activeSheet, operation.at, operation.count);
    else model.deleteColumns(activeSheet, operation.at, operation.count);

    return before.flatMap(({ sheetId, sheet, row, column, canonical }) => {
      let shiftedRow = row;
      let shiftedColumn = column;
      if (sheet === activeSheet && operation.type !== 'rename-sheet') {
        const coordinate = operation.axis === 'row' ? row : column;
        if (operation.type === 'delete-axis' && coordinate >= operation.at && coordinate < operation.at + operation.count) return [];
        const movement = coordinate < operation.at ? 0 : (operation.type === 'insert-axis' ? 1 : -1) * operation.count;
        if (operation.axis === 'row') shiftedRow += movement;
        else shiftedColumn += movement;
      }
      const updated = model.getCellContent(sheet, shiftedRow, shiftedColumn);
      if (updated === canonical) return [];
      if (!updated.startsWith('=')) throw new Error('Workbook formulas could not be preserved.');
      return [{ sheetId, row, column, input: updated }];
    });
  } finally {
    model.free();
  }
}

export function fillWorkbookCells(WorkbookModel: typeof Model, workbook: FormulaWorkbook, fill: WorkbookFill) {
  const sheet = workbook.sheets.findIndex(({ id }) => id === fill.sheetId);
  if (sheet < 0) throw new Error('Sheet is no longer available.');
  const { firstRow, firstColumn, lastRow, lastColumn } = rangeBounds(fill.source);
  const area: Area = { sheet, row: firstRow, column: firstColumn, height: lastRow - firstRow + 1, width: lastColumn - firstColumn + 1 };
  const model = new WorkbookModel(workbook.title, 'en', 'UTC', 'en');
  try {
    populateModel(model, workbook);
    if (fill.axis === 'row') model.autoFillRows(area, fill.to);
    else model.autoFillColumns(area, fill.to);
    const fromRow = fill.axis === 'row' && fill.to < firstRow ? fill.to : firstRow;
    const fromColumn = fill.axis === 'column' && fill.to < firstColumn ? fill.to : firstColumn;
    const toRow = fill.axis === 'row' ? Math.max(lastRow, fill.to) : lastRow;
    const toColumn = fill.axis === 'column' ? Math.max(lastColumn, fill.to) : lastColumn;
    const cells: (CellAddress & { input: string | null })[] = [];
    for (let row = fromRow; row <= toRow; row += 1) {
      for (let column = fromColumn; column <= toColumn; column += 1) {
        if (row >= firstRow && row <= lastRow && column >= firstColumn && column <= lastColumn) continue;
        cells.push({ row, column, input: model.getCellContent(sheet, row, column) || null });
      }
    }
    return cells;
  } finally {
    model.free();
  }
}
