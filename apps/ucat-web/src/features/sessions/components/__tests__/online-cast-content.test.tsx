/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { OnlineCastAudience } from '../online-cast-audience';
import { onlineCastSnapshot } from '@/lib/ucat/live-sessions/online-cast-contract';

const snapshotStandIn = jest.fn();
jest.mock('../../hooks/use-online-cast-snapshot', () => ({ useOnlineCastSnapshot: () => snapshotStandIn() }));
const sessionId = 'a5980000-0000-4000-8000-000000000072';
const blockId = 'a5980000-0000-4000-8000-000000000073';
const questionId = 'a5980000-0000-4000-8000-000000000074';
const base = { status: 'presented', generation: 3, revision: 8, blockId, questionId, ink: { generation: 3, blockId, questionId, strokes: [] } };

it('DEV-598 displays a Lesson text projection with rendered maths and an image placeholder', () => {
  const snapshot = onlineCastSnapshot.parse({ ...base, content: { stem: 'Solve x squared', prompt: '', options: [], stemRich: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Solve ' }, { type: 'inlineMath', attrs: { latex: 'x^2' } }, { type: 'text', text: ' [Image unavailable]' }] }] }, promptRich: null, optionsRich: [] } });
  snapshotStandIn.mockReturnValue({ access: 'available', snapshot });
  const view = render(<OnlineCastAudience sessionId={sessionId} />);
  expect(screen.getByText('[Image unavailable]')).toBeTruthy();
  expect(view.container.querySelector('.katex')).not.toBeNull();
  expect(view.container.querySelector('img, iframe, video')).toBeNull();
});
it('DEV-598 displays trainer prompt and word choices without worked answers', () => {
  const snapshot = onlineCastSnapshot.parse({ ...base, content: { stem: 'The clinician was careful.', prompt: 'Place each word in its sentence.', options: ['careful', 'patient'], stemRich: null, promptRich: null, optionsRich: [null, null] } });
  if (snapshot.status !== 'presented') throw new Error('Expected a presented trainer item');
  snapshotStandIn.mockReturnValue({ access: 'available', snapshot });
  const view = render(<OnlineCastAudience sessionId={sessionId} />);
  expect(screen.getByText('Place each word in its sentence.')).toBeTruthy();
  expect(screen.getByText('patient')).toBeTruthy();
  expect(view.container.textContent).not.toContain('correctAnswer');
  expect(onlineCastSnapshot.safeParse({ ...snapshot, content: { ...snapshot.content, correctAnswer: 'patient' } }).success).toBe(false);
});
it('DEV-598 maths does not create external links from untrusted notation', () => {
  const snapshot = onlineCastSnapshot.parse({ ...base, content: { stem: '', prompt: '', options: [], stemRich: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '\\href{https://example.com}{x}' } }] }] }, promptRich: null, optionsRich: [] } });
  snapshotStandIn.mockReturnValue({ access: 'available', snapshot });
  const view = render(<OnlineCastAudience sessionId={sessionId} />);
  expect(view.container.querySelector('a')).toBeNull();
});
