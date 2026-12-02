import type { FormulaWorkbook } from '../formulas/model';

/** Generate an Excel copy from saved inputs without modifying the native workbook. */
export async function exportWorkbookXlsx(workbook: FormulaWorkbook): Promise<Blob> {
  const worker = new Worker(new URL('./exportWorkbook.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeout);
      worker.terminate();
    };
    const fail = () => {
      cleanup();
      reject(new Error('Could not create the Excel copy.'));
    };
    const timeout = window.setTimeout(fail, 15_000);
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (!(data instanceof Blob) || data.size === 0) return fail();
      cleanup();
      resolve(data);
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    try {
      worker.postMessage(workbook);
    } catch {
      fail();
    }
  });
}
