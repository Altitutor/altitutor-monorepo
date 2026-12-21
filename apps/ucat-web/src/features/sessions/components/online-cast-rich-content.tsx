'use client';

import { createElement, type ReactNode } from 'react';
import { UcatCastMath } from '@altitutor/ui';
import type { OnlineCastRichNode } from '@/lib/ucat/live-sessions/online-cast-rich';

function renderNode(node: OnlineCastRichNode, key: number): ReactNode {
  if (node.type === 'text') {
    let text: ReactNode = node.text ?? '';
    for (const mark of node.marks ?? []) {
      const tag = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', code: 'code', superscript: 'sup', subscript: 'sub' }[mark.type];
      text = createElement(tag, null, text);
    }
    return <span key={key}>{text}</span>;
  }
  if (node.type === 'inlineMath' || node.type === 'blockMath') return <UcatCastMath key={key} latex={node.attrs?.latex ?? ''} display={node.type === 'blockMath'} />;
  if (node.type === 'hardBreak') return <br key={key} />;
  if (node.type === 'horizontalRule') return <hr key={key} />;
  const tags = { doc: 'div', paragraph: 'p', heading: `h${node.attrs?.level ?? 2}`, bulletList: 'ul', orderedList: 'ol', listItem: 'li', blockquote: 'blockquote', table: 'table', tableRow: 'tr', tableCell: 'td', tableHeader: 'th' } as const;
  const tag = tags[node.type];
  const spans = node.type === 'tableCell' || node.type === 'tableHeader' ? { colSpan: node.attrs?.colspan, rowSpan: node.attrs?.rowspan } : {};
  return createElement(tag, { key, ...spans }, (node.content ?? []).map(renderNode));
}

export function OnlineCastRichContent({ document, fallback }: { document: OnlineCastRichNode | null; fallback: string }) {
  return document ? <>{renderNode(document, 0)}</> : <>{fallback}</>;
}
