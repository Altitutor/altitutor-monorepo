'use client';

import type { CompletionContext } from '@ironcalc/wasm';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CalculatedCells, FormulaWorkbook, FormulaWorkerRequest, FormulaWorkerResponse } from './model';

const noCells: CalculatedCells = {};
const calculationTimeoutMs = 7_000;

type Calculation = {
  workbook: FormulaWorkbook;
  response: Extract<FormulaWorkerResponse, { status: 'calculated' | 'error' }>;
};

export function useWorkbookCalculation(workbook: FormulaWorkbook | undefined) {
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const completionSequence = useRef(0);
  const [calculation, setCalculation] = useState<Calculation | null>(null);

  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);

  useEffect(() => {
    if (!workbook) return;

    const requestId = ++sequence.current;
    let active: Worker | null = null;
    const reportFailure = () => setCalculation({ workbook, response: { requestId, status: 'error' } });
    const debounce = window.setTimeout(() => {
      try {
        active = worker.current ?? new Worker(new URL('./formula.worker.ts', import.meta.url), { type: 'module' });
        worker.current = active;
      } catch {
        reportFailure();
        return;
      }
      const fail = () => {
        window.clearTimeout(timeout);
        active?.terminate();
        if (worker.current === active) worker.current = null;
        reportFailure();
      };
      const timeout = window.setTimeout(fail, calculationTimeoutMs);
      active.onmessage = (event: MessageEvent<FormulaWorkerResponse>) => {
        if (event.data.requestId !== requestId || (event.data.status !== 'calculated' && event.data.status !== 'error')) return;
        window.clearTimeout(timeout);
        setCalculation({ workbook, response: event.data });
      };
      active.onerror = fail;
      active.postMessage({ requestId, workbook, type: 'calculate' } satisfies FormulaWorkerRequest);
      removeListeners = () => {
        window.clearTimeout(timeout);
        if (active) {
          active.onmessage = null;
          active.onerror = null;
        }
      };
    }, 80);

    let removeListeners: (() => void) | undefined;
    return () => {
      window.clearTimeout(debounce);
      removeListeners?.();
    };
  }, [workbook]);

  const requestCompletion = useCallback((text: string, cursor: number, receive: (data: CompletionContext) => void) => {
    let active: Worker;
    try {
      active = worker.current ?? new Worker(new URL('./formula.worker.ts', import.meta.url), { type: 'module' });
      worker.current = active;
    } catch { return undefined; }
    const requestId = --completionSequence.current;
    function listener(event: MessageEvent<FormulaWorkerResponse>) {
      if (event.data.requestId !== requestId) return;
      active.removeEventListener('message', listener);
      if (event.data.status === 'completed') receive(event.data.context);
    }
    active.addEventListener('message', listener);
    active.postMessage({ type: 'complete', requestId, text, cursor } satisfies FormulaWorkerRequest);
    return () => active.removeEventListener('message', listener);
  }, []);

  const current = calculation?.workbook === workbook ? calculation : null;
  const lastCalculated = calculation?.response.status === 'calculated'
    ? { workbook: calculation.workbook, cells: calculation.response.cells }
    : null;
  return {
    cells: current?.response.status === 'calculated' ? current.response.cells : noCells,
    status: !workbook ? 'idle' : current?.response.status ?? 'calculating',
    lastCalculated,
    requestCompletion,
  } as const;
}
