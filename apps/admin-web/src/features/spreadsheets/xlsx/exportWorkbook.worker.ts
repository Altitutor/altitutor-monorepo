import init, { Model } from '@ironcalc/wasm-xlsx';
import { applyWorkbookFormatting, populateModel, type FormulaWorkbook } from '../formulas/model';

globalThis.addEventListener('message', async ({ data: workbook }: MessageEvent<FormulaWorkbook>) => {
  let model: Model | undefined;
  try {
    await init();
    model = new Model(workbook.title, 'en', 'UTC', 'en');
    populateModel(model, workbook);
    applyWorkbookFormatting(model, workbook);
    model.resumeEvaluation();
    model.evaluate();

    const bytes = new Uint8Array(model.toXlsx());
    globalThis.postMessage(new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }));
  } catch {
    globalThis.postMessage(null);
  } finally {
    model?.free();
  }
}, { once: true });
