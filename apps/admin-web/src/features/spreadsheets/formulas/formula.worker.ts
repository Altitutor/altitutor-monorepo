import init, { Model } from '@ironcalc/wasm';
import { calculateWorkbook, transformWorkbookFormulas, type FormulaWorkerRequest, type FormulaWorkerResponse } from './model';

const calculationEngine = init();

globalThis.addEventListener('message', async (event: MessageEvent<FormulaWorkerRequest>) => {
  const job = event.data;
  const { requestId, workbook } = job;
  let response: FormulaWorkerResponse;
  try {
    await calculationEngine;
    response = job.type === 'calculate'
      ? { requestId, status: 'calculated', cells: calculateWorkbook(Model, workbook) }
      : { requestId, status: 'transformed', formulas: transformWorkbookFormulas(Model, workbook, job.operation) };
  } catch {
    response = { requestId, status: 'error' };
  }
  globalThis.postMessage(response);
});
