'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@altitutor/ui';
import type { ResourceFilePresentation } from '@/lib/sentry/resource-file-diagnostic';

type Pdfjs = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: {
    url: string;
    withCredentials?: boolean;
    cMapUrl?: string;
    cMapPacked?: boolean;
    standardFontDataUrl?: string;
    wasmUrl?: string;
  }) => PdfLoadingTask;
};

type PdfLoadingTask = {
  promise: Promise<PdfDocument>;
  destroy: () => Promise<void>;
};

type PdfDocument = {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPage>;
};

type PdfViewport = { width: number; height: number };

type PdfPage = {
  getViewport: (params: { scale: number }) => PdfViewport;
  render: (params: {
    canvas: HTMLCanvasElement;
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfViewport;
  }) => { promise: Promise<void> };
};

const pdfjsAssetPath = process.env.NEXT_PUBLIC_PDFJS_ASSET_PATH;
let pdfjsLoad: Promise<Pdfjs> | null = null;

function importPublicEsm(href: string): Promise<unknown> {
  // Next webpack wraps pdfjs-dist 5 ESM and throws
  // `Object.defineProperty called on non-object`. A Function-built import()
  // is invisible to the bundler and loads `/pdfjs` as a native module.

  const importer = new Function('href', 'return import(href)') as (
    url: string,
  ) => Promise<unknown>;
  return importer(href);
}

function loadPdfjs(): Promise<Pdfjs> {
  if (!pdfjsLoad) {
    pdfjsLoad = importPublicEsm(`${pdfjsAssetPath}/pdf.min.mjs`).then((mod) => {
      const pdfjs = mod as Pdfjs;
      pdfjs.GlobalWorkerOptions.workerSrc = `${pdfjsAssetPath}/pdf.worker.min.mjs`;
      return pdfjs;
    });
  }
  return pdfjsLoad;
}

export function ResourcePdfPages({
  url,
  filename,
  className,
  onReady,
  onRetry,
  onPresentation,
  isRetrying = false,
}: {
  url: string;
  filename: string;
  className?: string;
  onReady?: (loadedUrl: string) => void;
  onRetry?: () => void;
  onPresentation?: (state: ResourceFilePresentation) => void;
  isRetrying?: boolean;
}) {
  const [retryAttempt, setRetryAttempt] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const [load, setLoad] = useState<{
    url: string;
    retryAttempt: number;
    status: 'loading' | 'ready' | 'error';
    hasPages?: boolean;
  }>({ url, retryAttempt, status: 'loading' });
  const { status } = load;

  useEffect(() => {
    const root = rootRef.current;
    const pages = pagesRef.current;
    if (!root || !pages) return undefined;

    let cancelled = false;
    let loadingTask: PdfLoadingTask | null = null;
    setLoad({ url, retryAttempt, status: 'loading' });
    pages.replaceChildren();

    void (async () => {
      try {
        const pdfjs = await loadPdfjs();
        if (cancelled) return;
        loadingTask = pdfjs.getDocument({
          url,
          withCredentials: false,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          wasmUrl: '/pdfjs/wasm/',
        });
        const doc = await loadingTask.promise;
        if (cancelled) return;

        const targetWidth = Math.max(root.clientWidth, 320);
        for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
          const page = await doc.getPage(pageNumber);
          if (cancelled) return;
          const unscaled = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: targetWidth / unscaled.width,
          });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.className = 'block w-full bg-white';
          const canvasContext = canvas.getContext('2d');
          if (!canvasContext) continue;
          await page.render({
            canvas,
            canvasContext,
            viewport,
          }).promise;
          if (cancelled) return;
          pages.appendChild(canvas);
        }
        if (!cancelled) {
          setLoad({ url, retryAttempt, status: 'ready', hasPages: pages.childElementCount > 0 });
          onReadyRef.current?.(url);
        }
      } catch {
        if (!cancelled) setLoad({ url, retryAttempt, status: 'error' });
      }
    })();

    return () => {
      cancelled = true;
      pages.replaceChildren();
      // PDF.js owns document/worker cleanup on the task, including pending loads.
      if (loadingTask) void loadingTask.destroy().catch(() => undefined);
    };
  }, [url, retryAttempt]);

  const observedStatus = load.url === url && load.retryAttempt === retryAttempt ? status : 'loading';
  const presentation = observedStatus === 'ready' ? (load.hasPages ? 'pdf_ready' : 'pdf_unobserved')
    : observedStatus === 'loading' ? 'pdf_loading' : onRetry ? 'pdf_retry' : 'pdf_error';
  useEffect(() => {
    onPresentation?.(presentation);
  }, [onPresentation, presentation]);

  return (
    <div
      ref={rootRef}
      data-pdf-preview="paginated"
      className={['overflow-auto rounded-md border bg-muted/30', className]
        .filter(Boolean)
        .join(' ')}
      aria-label={filename}
    >
      {status === 'loading' ? (
        <p className="p-4 text-sm text-muted-foreground">Loading PDF…</p>
      ) : null}
      {status === 'error' ? (
        <div className="space-y-3 p-4">
          <p className="text-sm text-destructive">Couldn’t load this PDF.</p>
          {onRetry ? <Button type="button" variant="outline" disabled={isRetrying}
            onClick={() => { onRetry(); setRetryAttempt((attempt) => attempt + 1); }}>
            {isRetrying ? 'Retrying…' : 'Retry PDF'}
          </Button> : null}
        </div>
      ) : null}
      <div ref={pagesRef} className="w-full" />
    </div>
  );
}
