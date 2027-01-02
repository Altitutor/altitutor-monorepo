/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { OnlineCastView } from '../online-cast-audience';
import type { OnlineCastSnapshot } from '@/lib/ucat/live-sessions/online-cast-contract';

const sessionId = 'a5980000-0000-4000-8000-000000000081';
const pdf: OnlineCastSnapshot = { status: 'media', generation: 1, revision: 1, blockId: 'a5980000-0000-4000-8000-000000000082', itemId: 'a5980000-0000-4000-8000-000000000124', kind: 'file', url: null };

it('DEV-598 creates separate PDF viewers and removes a viewer on access loss', () => {
  const first = render(<OnlineCastView sessionId={sessionId} access="available" snapshot={pdf} />);
  const second = render(<OnlineCastView sessionId={sessionId} access="available" snapshot={pdf} />);
  const frames = screen.getAllByTitle('Presented PDF');
  expect(frames).toHaveLength(2);
  expect(frames[0]).not.toBe(frames[1]);
  expect(frames[0].getAttribute('src')).toBe(`/api/ucat/live-sessions/${sessionId}/online-cast/file?generation=1`);
  first.rerender(<OnlineCastView sessionId={sessionId} access="unavailable" snapshot={null} />);
  expect(screen.getByText('Cast unavailable')).toBeTruthy();
  expect(screen.getAllByTitle('Presented PDF')).toHaveLength(1);
  second.unmount();
});

it('DEV-598 replaces the selected PDF frame when the tutor selects a video', () => {
  const view = render(<OnlineCastView sessionId={sessionId} access="available" snapshot={pdf} />);
  const oldFrame = screen.getByTitle('Presented PDF');
  const video: OnlineCastSnapshot = { ...pdf, generation: 2, itemId: 'a5980000-0000-4000-8000-000000000123', kind: 'video', url: 'https://player.vimeo.com/video/123456' };
  view.rerender(<OnlineCastView sessionId={sessionId} access="available" snapshot={video} />);
  const newFrame = screen.getByTitle('Presented video');
  expect(newFrame).not.toBe(oldFrame);
  expect(newFrame.getAttribute('src')).toBe('https://player.vimeo.com/video/123456');
  expect(screen.queryByTitle('Presented PDF')).toBeNull();
});
