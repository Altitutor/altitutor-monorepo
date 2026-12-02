import type { WorkbookAxisInsertion, WorkbookFormulaCell, WorkbookSnapshot } from '../types';
import type { FormulaWorkerRequest, FormulaWorkerResponse } from './model';

export function prepareWorkbookInsertion(workbook: WorkbookSnapshot, insertion: WorkbookAxisInsertion) {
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
      reject(new Error('Could not update the workbook formulas for this insertion.'));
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
    worker.postMessage({ type: 'insert-axis', requestId: 1, workbook, insertion } satisfies FormulaWorkerRequest);
  });
}
