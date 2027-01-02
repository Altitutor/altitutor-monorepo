import katex from 'katex';
import 'katex/dist/katex.min.css';

export function UcatCastMath({ latex, display }: { latex: string; display: boolean }) {
  const html = katex.renderToString(latex, { displayMode: display, throwOnError: false, trust: false, maxExpand: 200, maxSize: 10 });
  return display
    ? <div aria-label="Mathematical expression" dangerouslySetInnerHTML={{ __html: html }} />
    : <span aria-label="Mathematical expression" dangerouslySetInnerHTML={{ __html: html }} />;
}
