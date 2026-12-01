import { randomUUID } from 'node:crypto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@altitutor/ui';
import { DocumentSkillPublication } from '../DocumentSkillPublication';
import { workspaceRequest } from '../../api/files';
import { filesWorkspaceKey } from '../../constants';

jest.mock('../../api/files', () => ({
  ...jest.requireActual('../../api/files'),
  workspaceRequest: jest.fn(),
}));

it('replays an unconfirmed publication with the original approval even after the published revision refreshes', async () => {
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
  const request = jest.mocked(workspaceRequest);
  const key = [...filesWorkspaceKey, 'skill', 'note'] as const;
  const previous = { id: 'old-publication', document_revision: 1, description: 'Previous procedure', approved_at: '2026-01-01' };
  const other = { ...previous, id: 'other-publication', description: 'Another staff member published' };
  request.mockResolvedValueOnce({ published: previous }).mockRejectedValueOnce(new TypeError('Connection dropped'))
    .mockResolvedValueOnce({ id: 'note' }).mockResolvedValueOnce({ published: other });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={cache}><ToastProvider>
    <DocumentSkillPublication noteId="note" revision={2} ready />
  </ToastProvider></QueryClientProvider>);

  const description = await screen.findByLabelText('When agents should use this skill');
  fireEvent.change(description, { target: { value: 'Use when preparing a lesson.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish revision' }));
  const retry = await screen.findByRole('button', { name: 'Retry publication' });
  act(() => { cache.setQueryData(key, { published: other }); });
  fireEvent.click(retry);

  await waitFor(() => {
    const publicationRequests = request.mock.calls.filter(([, method]) => method === 'PATCH');
    expect(publicationRequests).toHaveLength(2);
    expect(publicationRequests[0][2]).toMatchObject({ expectedSkillId: 'old-publication', description: 'Use when preparing a lesson.' });
    expect(publicationRequests[1][2]).toEqual(publicationRequests[0][2]);
  });
});
