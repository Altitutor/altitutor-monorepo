import type { WorkbookFormulaCell, WorkbookFormulaOperation, WorkbookSnapshot } from '../types';
import type { FormulaWorkerRequest, FormulaWorkerResponse, WorkbookFill } from './model';

function prepareFormulaOperation(workbook: WorkbookSnapshot, operation:
  { type: 'transform'; operation: WorkbookFormulaOperation } | { type: 'fill'; fill: WorkbookFill }) {
  return new Promise<FormulaWorkerResponse>((resolve, reject) => {
    const worker = new Worker(new URL('./formula.worker.ts', import.meta.url), { type: 'module' });
    const close = () => {
      window.clearTimeout(timer);
      worker.terminate();
    };
    const fail = () => {
      close();
      reject(new Error('Could not preserve formulas for this change. Try again.'));
    };
    const timer = window.setTimeout(fail, 7_000);
    worker.onmessage = ({ data }: MessageEvent<FormulaWorkerResponse>) => {
      close();
      resolve(data);
    };
    worker.onerror = fail;
    worker.postMessage({ ...operation, requestId: 1, workbook } satisfies FormulaWorkerRequest);
  });
}

export async function prepareWorkbookFormulaChange(workbook: WorkbookSnapshot, operation: WorkbookFormulaOperation): Promise<WorkbookFormulaCell[]> {
  if (!workbook.sheets.some(({ cells }) => cells.some(({ input }) => input?.startsWith('=')))) return [];
  const response = await prepareFormulaOperation(workbook, { type: 'transform', operation });
  if (response.status !== 'transformed') throw new Error('Could not preserve formulas for this change. Try again.');
  return response.formulas;
}

export async function prepareWorkbookFill(workbook: WorkbookSnapshot, fill: WorkbookFill) {
  const response = await prepareFormulaOperation(workbook, { type: 'fill', fill });
  if (response.status !== 'filled') throw new Error('Could not fill this range. Try again.');
  return response.cells;
}
