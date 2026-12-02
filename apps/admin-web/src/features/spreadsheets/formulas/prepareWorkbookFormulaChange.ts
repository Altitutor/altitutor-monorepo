import type { WorkbookFormulaCell, WorkbookFormulaOperation, WorkbookSnapshot } from '../types';
import type { FormulaWorkerRequest, FormulaWorkerResponse } from './model';

export function prepareWorkbookFormulaChange(workbook: WorkbookSnapshot, operation: WorkbookFormulaOperation) {
  if (!workbook.sheets.some(({ cells }) => cells.some(({ input }) => input?.startsWith('=')))) {
    return Promise.resolve<WorkbookFormulaCell[]>([]);
  }

  return new Promise<WorkbookFormulaCell[]>((resolve, reject) => {
    const worker = new Worker(new URL('./formula.worker.ts', import.meta.url), { type: 'module' });
    const close = () => {
      window.clearTimeout(timer);
      worker.terminate();
    };
    const fail = () => {
      close();
      reject(new Error('Could not preserve formulas for this change. Check the sheet name and try again.'));
    };
    const timer = window.setTimeout(fail, 7_000);
    worker.onmessage = ({ data }: MessageEvent<FormulaWorkerResponse>) => {
      if (data.status !== 'transformed') {
        fail();
        return;
      }
      close();
      resolve(data.formulas);
    };
    worker.onerror = fail;
    worker.postMessage({ type: 'transform', requestId: 1, workbook, operation } satisfies FormulaWorkerRequest);
  });
}
