import type { Model } from '@ironcalc/wasm';
import type { WorkbookAxisInsertion, WorkbookFormulaCell } from '../types';

export type FormulaWorkbook = {
  title: string;
  sheets: {
    id: string;
    name: string;
    cells: { row: number; column: number; input: string | null }[];
  }[];
};

export type CalculatedCells = Record<string, Record<string, string>>;

type FormulaJob = { requestId: number; workbook: FormulaWorkbook };
type CalculationRequest = FormulaJob & { type: 'calculate' };
type InsertionRequest = FormulaJob & { type: 'insert-axis'; insertion: WorkbookAxisInsertion };
export type FormulaWorkerRequest = CalculationRequest | InsertionRequest;
export type FormulaWorkerResponse = { requestId: number } & (
  | { status: 'calculated'; cells: CalculatedCells }
  | { status: 'transformed'; formulas: WorkbookFormulaCell[] }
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
    for (const { row, column, input } of cells) {
      if (input !== null && input !== '') model.setUserInput(sheet, row, column, input);
    }
  });
}

export function calculateWorkbook(WorkbookModel: typeof Model, workbook: FormulaWorkbook): CalculatedCells {
  const model = new WorkbookModel(workbook.title, 'en', 'UTC', 'en');
  try {
    populateModel(model, workbook);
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

export function transformWorkbookFormulas(
  WorkbookModel: typeof Model,
  workbook: FormulaWorkbook,
  { sheetId, axis, at, count }: WorkbookAxisInsertion,
): WorkbookFormulaCell[] {
  const model = new WorkbookModel(workbook.title, 'en', 'UTC', 'en');
  try {
    populateModel(model, workbook);
    const activeSheet = workbook.sheets.findIndex(({ id }) => id === sheetId);
    if (activeSheet < 0) throw new Error('Sheet is no longer available.');
    const before = workbook.sheets.flatMap(({ id, cells }, sheet) => cells.flatMap(({ row, column, input }) =>
      input?.startsWith('=') ? [{ sheetId: id, sheet, row, column, canonical: model.getCellContent(sheet, row, column) }] : [],
    ));
    if (axis === 'row') model.insertRows(activeSheet, at, count);
    else model.insertColumns(activeSheet, at, count);

    return before.flatMap(({ sheetId, sheet, row, column, canonical }) => {
      const shiftedRow = sheet === activeSheet && axis === 'row' && row >= at ? row + count : row;
      const shiftedColumn = sheet === activeSheet && axis === 'column' && column >= at ? column + count : column;
      const updated = model.getCellContent(sheet, shiftedRow, shiftedColumn);
      if (updated === canonical) return [];
      if (!updated.startsWith('=')) throw new Error('Workbook formulas could not be preserved.');
      return [{ sheetId, row, column, input: updated }];
    });
  } finally {
    model.free();
  }
}
