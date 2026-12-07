import init, { getTokens, Model } from '@ironcalc/wasm';
import { calculateWorkbook, fillWorkbookCells, transformWorkbookFormulas, type FormulaWorkerRequest, type FormulaWorkerResponse } from './model';

const calculationEngine = init();
let completionModel: Model | undefined;

globalThis.addEventListener('message', async (event: MessageEvent<FormulaWorkerRequest>) => {
  const job = event.data;
  const { requestId } = job;
  let response: FormulaWorkerResponse;
  try {
    await calculationEngine;
    switch (job.type) {
      case 'calculate':
        response = { requestId, status: 'calculated', cells: calculateWorkbook(Model, job.workbook) };
        break;
      case 'transform':
        response = { requestId, status: 'transformed', formulas: transformWorkbookFormulas(Model, getTokens, job.workbook, job.operation) };
        break;
      case 'fill':
        response = { requestId, status: 'filled', cells: fillWorkbookCells(Model, job.workbook, job.fill) };
        break;
      case 'complete':
        completionModel ??= new Model('Formula completion', 'en', 'UTC', 'en');
        response = { requestId, status: 'completed', context: completionModel.getFormulaCompletion(0, 1, 1, job.text, job.cursor) };
        break;
    }
  } catch {
    response = { requestId, status: 'error' };
  }
  globalThis.postMessage(response);
});
