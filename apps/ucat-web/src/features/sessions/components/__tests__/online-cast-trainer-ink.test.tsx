/** @jest-environment jsdom */
import { render } from '@testing-library/react';
import { OnlineCastAudience } from '../online-cast-audience';
import { onlineCastSnapshot } from '@/lib/ucat/live-sessions/online-cast-contract';

const snapshotStandIn = jest.fn();
jest.mock('../../hooks/use-online-cast-snapshot', () => ({ useOnlineCastSnapshot: () => snapshotStandIn() }));
const sessionId = 'a5980000-0000-4000-8000-000000000072';
const blockId = 'a5980000-0000-4000-8000-000000000073';
const questionId = 'a5980000-0000-4000-8000-000000000074';
const snapshot = onlineCastSnapshot.parse({ status: 'presented', generation: 3, revision: 8, blockId, questionId,
  content: { stem: 'The clinician was careful.', prompt: 'Place each word in its sentence.', options: ['apple', 'zeal'], stemRich: null, promptRich: null, optionsRich: [null, null] },
  ink: { generation: 3, blockId, questionId, strokes: [{ region: 'option:1', tool: 'pen', colour: '#2563eb', points: [{ x: 0.2, y: 0.4 }, { x: 0.8, y: 0.6 }] }] },
});

it('DEV-598 places a mapped trainer stroke only over its selected option and clears it on lost access', () => {
  snapshotStandIn.mockReturnValue({ access: 'available', snapshot });
  const view = render(<OnlineCastAudience sessionId={sessionId} />);
  const first = view.container.querySelector('[data-online-cast-region="option:0"]');
  const second = view.container.querySelector('[data-online-cast-region="option:1"]');
  expect(first?.textContent).toBe('apple');
  expect(second?.textContent).toBe('zeal');
  expect(first?.querySelector('polyline')).toBeNull();
  expect(second?.querySelector('polyline')?.getAttribute('points')).toBe('200,400 800,600');
  expect(view.container.textContent).not.toContain('kw1');
  snapshotStandIn.mockReturnValue({ access: 'unavailable', snapshot });
  view.rerender(<OnlineCastAudience sessionId={sessionId} />);
  expect(view.container.querySelector('polyline')).toBeNull();
});
