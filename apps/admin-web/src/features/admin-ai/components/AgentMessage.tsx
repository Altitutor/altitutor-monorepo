'use client';

import Link from 'next/link';
import { Fragment, memo, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkAgentRecords } from './remark-agent-records';
import { Check, CircleAlert, LoaderCircle } from 'lucide-react';
import { EntityChipIcon, entityChipStyles, entityReferenceDragProps, type JSONContent } from '@altitutor/ui';
import { AltiAgentIcon } from '@/shared/components/AltiAgentIcon';
import { openEntityReference, referenceKey } from '@/shared/utils/entityReference';
import { entityReference, readAgentToolParts, type AgentChatMessage, type AgentEntity } from '../chat-content';

export function EntityChip({ entity }: { entity: AgentEntity }) {
  return (
    <button type="button" data-mention="true" data-type={entity.type} data-id={entity.id}
      {...entityReferenceDragProps(entity)} onClick={() => openEntityReference(entity.type, entity.id)}
      className={`${entityChipStyles} max-w-full align-middle`}>
      <EntityChipIcon entityType={entity.type} />
      <span className="truncate">{entity.label}</span>
    </button>
  );
}

export function formatComposerNode(value: unknown, entities: Map<string, AgentEntity>, depth = 0): ReactNode {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 20) return null;
  const node = value as JSONContent;
  if (node.type === 'mention') {
    const mention = entityReference.safeParse(node.attrs);
    if (!mention.success) return null;
    const entity = entities.get(referenceKey(mention.data));
    return entity ? <EntityChip entity={entity} /> : <span>@{mention.data.label}</span>;
  }
  if (node.type === 'text') {
    let text: ReactNode = typeof node.text === 'string' ? node.text : '';
    for (const mark of Array.isArray(node.marks) ? node.marks : []) {
      if (mark?.type === 'bold') text = <strong>{text}</strong>;
      if (mark?.type === 'italic') text = <em>{text}</em>;
      if (mark?.type === 'strike') text = <s>{text}</s>;
      if (mark?.type === 'underline') text = <u>{text}</u>;
      if (mark?.type === 'code') text = <code>{text}</code>;
      const href = mark?.attrs?.href;
      if (mark?.type === 'link' && typeof href === 'string') {
        if (/^\/(?![\/\\])/u.test(href)) text = <Link href={href} className="underline">{text}</Link>;
        if (/^https?:\/\//iu.test(href)) text = <a href={href} target="_blank" rel="noreferrer" className="underline">{text}</a>;
      }
    }
    return text;
  }
  const children = Array.isArray(node.content) ? node.content.map((child, index) => (
    <Fragment key={index}>{formatComposerNode(child, entities, depth + 1)}</Fragment>
  )) : null;
  switch (node.type) {
    case 'paragraph': return <p className="whitespace-pre-wrap">{children}</p>;
    case 'hardBreak': return <br />;
    case 'heading': return <p className="font-semibold">{children}</p>;
    case 'bulletList': return <ul className="list-disc pl-5">{children}</ul>;
    case 'orderedList': return <ol className="list-decimal pl-5">{children}</ol>;
    case 'taskList': return <ul className="space-y-1">{children}</ul>;
    case 'taskItem': return <li className="flex items-start gap-2">
      <input type="checkbox" aria-label="Task completed" checked={node.attrs?.checked === true} readOnly disabled />
      <div>{children}</div>
    </li>;
    case 'table': return <div className="overflow-x-auto"><table className="border-collapse"><tbody>{children}</tbody></table></div>;
    case 'tableRow': return <tr>{children}</tr>;
    case 'tableHeader': return <th className="border px-2 py-1 text-left">{children}</th>;
    case 'tableCell': return <td className="border px-2 py-1">{children}</td>;
    case 'listItem': return <li>{children}</li>;
    case 'blockquote': return <blockquote className="border-l-2 pl-3">{children}</blockquote>;
    case 'codeBlock': return <pre className="overflow-x-auto">{children}</pre>;
    default: return <>{children}</>;
  }
}

export const AgentMessage = memo(function AgentMessage({ message, streaming }: { message: AgentChatMessage; streaming: boolean }) {
  const text = message.parts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n');
  const streamed = message.role === 'assistant' && !message.metadata?.activities
    ? readAgentToolParts(message.parts) : undefined;
  const entities = [...(message.metadata?.entities ?? []), ...(streamed?.entities ?? [])];
  const activities = message.metadata?.activities ?? streamed?.activities;
  const entityByKey = new Map(entities?.map((entity) => [referenceKey(entity), entity]));
  if (message.role === 'user') {
    return (
      <article aria-label="You" className="ml-auto w-fit max-w-[89%] break-words rounded-2xl rounded-br-md bg-muted px-4 py-3 text-sm leading-relaxed">
        {message.metadata?.document
          ? formatComposerNode(message.metadata.document, entityByKey)
          : <p className="whitespace-pre-wrap">{text}</p>}
      </article>
    );
  }

  const completeText = streaming ? text.replace(/\[\[entity:[^\]]*\]?$/u, '') : text;
  const markdown = completeText.replace(/\[\[entity:([\w-]+:[\w+=/-]+)\]\]/gu, (_, key: string) =>
    entityByKey.has(key) ? `[Record](#agent-entity-${encodeURIComponent(key)})` : 'record',
  );
  if (!markdown && !activities?.length) return null;
  return (
    <article aria-label="Agent" className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 text-sm">
      <span className="flex size-7 items-center justify-center rounded-full border bg-background text-muted-foreground"><AltiAgentIcon className="size-4" /></span>
      <div className="min-w-0 space-y-3 pt-0.5">
        {Boolean(activities?.length) && (
          <ul aria-label="Data activity" className="space-y-1 text-xs text-muted-foreground">
            {activities?.map(({ id, label, state, count }) => (
              <li key={id} className="flex items-start gap-2 py-0.5">
                {state === 'failed' ? <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-label="Failed" />
                  : state === 'done' ? <Check className="mt-0.5 size-3.5 shrink-0" aria-label="Completed" />
                  : <LoaderCircle className="mt-0.5 size-3.5 shrink-0 motion-safe:animate-spin" aria-label="Running" />}
                <span>{label}{count !== undefined && ` · ${count} ${count === 1 ? 'row' : 'rows'}`}</span>
              </li>
            ))}
          </ul>
        )}
        {markdown && (
          <div className="prose prose-sm dark:prose-invert max-w-none break-words prose-p:leading-relaxed prose-pre:overflow-x-auto">
            <Markdown skipHtml remarkPlugins={streaming ? [remarkGfm] : [remarkGfm, remarkAgentRecords(entities)]} disallowedElements={['img']} components={{
              a: ({ href, children }) => {
                if (href?.startsWith('#agent-entity-')) {
                  const key = href.slice('#agent-entity-'.length);
                  const entity = entities?.find((entry) => encodeURIComponent(referenceKey(entry)) === key);
                  return entity ? <EntityChip entity={entity} /> : <>{children}</>;
                }
                return href?.startsWith('/') && !href.startsWith('//')
                  ? <Link href={href}>{children}</Link>
                  : <>{children}</>;
              },
            }}>{markdown}</Markdown>
          </div>
        )}
      </div>
    </article>
  );
});
