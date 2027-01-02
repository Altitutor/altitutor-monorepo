/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { OnlineCastAudience } from '../online-cast-audience';

const snapshotStandIn = jest.fn();
jest.mock('../../hooks/use-online-cast-snapshot', () => ({ useOnlineCastSnapshot: () => snapshotStandIn() }));
const snapshot = {
  status: 'presented', generation: 3, revision: 8,
  blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074',
  content: { stem: 'Every clinician has completed safety training.', prompt: 'Which conclusion follows?', options: ['Every clinician is trained.'], stemRich: null, promptRich: null, optionsRich: [null] },
  ink: { generation: 3, blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074', strokes: [{ region: 'option:0', tool: 'highlighter', colour: '#e11d48', points: [{ x: 0.2, y: 0.4 }, { x: 0.8, y: 0.6 }] }] },
};

it('DEV-598 renders authorized question ink and removes it when access is denied', () => {
  snapshotStandIn.mockReturnValue({ access: 'available', snapshot });
  const view = render(<OnlineCastAudience sessionId="a5980000-0000-4000-8000-000000000072" />);
  expect(screen.getByText('Every clinician is trained.')).toBeTruthy();
  const line = view.container.querySelector('[data-online-cast-region="option:0"] polyline');
  expect(line?.getAttribute('points')).toBe('200,400 800,600');
  expect(line?.getAttribute('stroke')).toBe('#e11d48');
  expect(line?.getAttribute('stroke-width')).toBe('18');
  expect(line?.getAttribute('opacity')).toBe('0.35');
  snapshotStandIn.mockReturnValue({ access: 'unavailable', snapshot });
  view.rerender(<OnlineCastAudience sessionId="a5980000-0000-4000-8000-000000000072" />);
  expect(screen.getByText('Cast unavailable')).toBeTruthy();
  expect(view.container.querySelector('polyline')).toBeNull();
});

it('DEV-598 renders answer-free formatted text without embedding remote media', () => {
  const content = { ...snapshot.content, stemRich: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'All clinicians', marks: [{ type: 'bold' }] }, { type: 'text', text: ' [Image unavailable]' }] }] } };
  snapshotStandIn.mockReturnValue({ access: 'available', snapshot: { ...snapshot, content } });
  const view = render(<OnlineCastAudience sessionId="a5980000-0000-4000-8000-000000000072" />);
  expect(view.container.querySelector('strong')?.textContent).toBe('All clinicians');
  expect(screen.getByText('[Image unavailable]')).toBeTruthy();
  expect(view.container.querySelector('img, iframe, video')).toBeNull();
});

it('DEV-598 does not render ink from a different question generation', () => {
  snapshotStandIn.mockReturnValue({ access: 'available', snapshot: { ...snapshot, generation: 4 } });
  const view = render(<OnlineCastAudience sessionId="a5980000-0000-4000-8000-000000000072" />);
  expect(screen.getByText('Which conclusion follows?')).toBeTruthy();
  expect(view.container.querySelector('polyline')).toBeNull();
});
