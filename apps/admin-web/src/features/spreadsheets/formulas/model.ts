import type { Model } from '@ironcalc/wasm';
import type { WorkbookFormulaCell, WorkbookFormulaOperation } from '../types';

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
type StructureRequest = FormulaJob & { type: 'transform'; operation: WorkbookFormulaOperation };
export type FormulaWorkerRequest = CalculationRequest | StructureRequest;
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
  operation: WorkbookFormulaOperation,
): WorkbookFormulaCell[] {
  const model = new WorkbookModel(workbook.title, 'en', 'UTC', 'en');
  try {
    populateModel(model, workbook);
    const activeSheet = workbook.sheets.findIndex(({ id }) => id === operation.sheetId);
    if (activeSheet < 0) throw new Error('Sheet is no longer available.');
    const before = workbook.sheets.flatMap(({ id, cells }, sheet) => cells.flatMap(({ row, column, input }) =>
      input?.startsWith('=') ? [{ sheetId: id, sheet, row, column, canonical: model.getCellContent(sheet, row, column) }] : [],
    ));
    if (operation.type === 'rename-sheet') model.renameSheet(activeSheet, operation.name);
    else if (operation.axis === 'row') model.insertRows(activeSheet, operation.at, operation.count);
    else model.insertColumns(activeSheet, operation.at, operation.count);

    return before.flatMap(({ sheetId, sheet, row, column, canonical }) => {
      const shifted = sheet === activeSheet && operation.type === 'insert-axis';
      const shiftedRow = shifted && operation.axis === 'row' && row >= operation.at ? row + operation.count : row;
      const shiftedColumn = shifted && operation.axis === 'column' && column >= operation.at ? column + operation.count : column;
      const updated = model.getCellContent(sheet, shiftedRow, shiftedColumn);
      if (updated === canonical) return [];
      if (!updated.startsWith('=')) throw new Error('Workbook formulas could not be preserved.');
      return [{ sheetId, row, column, input: updated }];
    });
  } finally {
    model.free();
  }
}
