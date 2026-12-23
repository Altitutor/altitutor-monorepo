'use client';

import { useOnlineCastSnapshot } from '../hooks/use-online-cast-snapshot';
import type { OnlineCastSnapshot } from '@/lib/ucat/live-sessions/online-cast-contract';
import { visibleOnlineCastInk, type OnlineCastInk } from '@/lib/ucat/live-sessions/online-cast-ink-contract';
import type { OnlineCastRichNode } from '@/lib/ucat/live-sessions/online-cast-rich';
import { OnlineCastRichContent } from './online-cast-rich-content';

function Region({ name, text, rich, strokes }: { name: string; text: string; rich: OnlineCastRichNode | null; strokes: OnlineCastInk['strokes'] }) {
  return <div className="relative whitespace-pre-wrap" data-online-cast-region={name}>
    <OnlineCastRichContent document={rich} fallback={text} />
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1000 1000" preserveAspectRatio="none">
      {strokes.filter((stroke) => stroke.region === name).map((stroke, index) => stroke.points.length === 1
        ? <circle key={index} cx={stroke.points[0].x * 1000} cy={stroke.points[0].y * 1000} r="5" fill={stroke.colour} opacity={stroke.tool === 'highlighter' ? 0.35 : 1} />
        : <polyline key={index} points={stroke.points.map((point) => `${point.x * 1000},${point.y * 1000}`).join(' ')} fill="none" stroke={stroke.colour} strokeWidth={stroke.tool === 'highlighter' ? 18 : stroke.tool.startsWith('laser') ? 7 : 3} opacity={stroke.tool === 'highlighter' ? 0.35 : 1} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
    </svg>
  </div>;
}

export function OnlineCastAudience({ sessionId }: { sessionId: string | null }) {
  const { access, snapshot } = useOnlineCastSnapshot(sessionId);
  return <OnlineCastView sessionId={sessionId} access={access} snapshot={snapshot} />;
}

export function OnlineCastView({ sessionId, access, snapshot }: { sessionId?: string | null; access: 'checking' | 'available' | 'unavailable'; snapshot: OnlineCastSnapshot | null }) {
  if (access !== 'available') return <p>{access === 'checking' ? 'Checking cast access' : 'Cast unavailable'}</p>;
  if (snapshot?.status === 'media' && sessionId) {
    const src = snapshot.kind === 'file' ? `/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/online-cast/file?generation=${snapshot.generation}` : snapshot.url;
    return src ? <section aria-label="Tutor cast" className="h-full"><iframe key={snapshot.generation} src={src} title={snapshot.kind === 'file' ? 'Presented PDF' : 'Presented video'} className="h-full w-full rounded-lg border" allow={snapshot.kind === 'video' ? 'encrypted-media; picture-in-picture' : undefined} /></section> : <p>Cast unavailable</p>;
  }
  if (snapshot?.status !== 'presented') return <p>Waiting for tutor</p>;
  const strokes = visibleOnlineCastInk(access, snapshot, snapshot.ink);
  return <section aria-label="Tutor cast">
    <Region name="stem" text={snapshot.content.stem} rich={snapshot.content.stemRich} strokes={strokes} />
    <Region name="prompt" text={snapshot.content.prompt} rich={snapshot.content.promptRich} strokes={strokes} />
    <ol>{snapshot.content.options.map((option, index) => <li key={index}><Region name={`option:${index}`} text={option} rich={snapshot.content.optionsRich[index] ?? null} strokes={strokes} /></li>)}</ol>
  </section>;
}
