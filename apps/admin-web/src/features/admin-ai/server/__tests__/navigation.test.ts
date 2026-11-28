/** @jest-environment node */
import { agentNavigationInput } from '../../navigation';
import { referenceDetails } from '@/features/entity-references/server/details';
import { describeOtherPanes, resolveAgentNavigation } from '../navigation';

jest.mock('server-only', () => ({}));
jest.mock('@/features/entity-references/server/details', () => ({ referenceDetails: jest.fn() }));

const id = 'e5ac876e-6258-423e-83ac-a4c737b4a702';
const client = {} as Parameters<typeof resolveAgentNavigation>[0];

afterEach(() => jest.resetAllMocks());

it('opens an allowlisted page and rejects URLs supplied as page names', async () => {
  const input = agentNavigationInput.parse({ page: 'sessions' });
  await expect(resolveAgentNavigation(client, input)).resolves.toEqual({
    pane: { href: '/sessions', title: 'Sessions' },
  });
  expect(agentNavigationInput.safeParse({ page: 'https://example.test' }).success).toBe(false);
  expect(agentNavigationInput.safeParse({ page: 'sessions', record: { type: 'session', id } }).success).toBe(false);
  expect(referenceDetails).not.toHaveBeenCalled();
});

it('verifies a session and targets a section on its actual Admin page', async () => {
  jest.mocked(referenceDetails).mockResolvedValue({ title: 'Session fixture', fields: [] });
  const input = agentNavigationInput.parse({ record: { type: 'session', id }, anchor: 'staff' });
  await expect(resolveAgentNavigation(client, input)).resolves.toEqual({
    pane: { href: `/sessions/${id}?paneSection=staff`, title: 'Session fixture' },
  });
  expect(referenceDetails).toHaveBeenCalledWith(client, 'session', id);
});

it('opens the conversation at the exact verified message and handles missing records', async () => {
  jest.mocked(referenceDetails).mockResolvedValueOnce({
    title: 'Message fixture', fields: [],
    destination: { kind: 'messages', id, title: 'Messages', query: `conversation=synthetic&message=${id}` },
  }).mockResolvedValueOnce(null);
  const input = agentNavigationInput.parse({ record: { type: 'message', id } });
  await expect(resolveAgentNavigation(client, input)).resolves.toEqual({
    pane: { href: `/messages?conversation=synthetic&message=${id}`, title: 'Messages' },
  });
  await expect(resolveAgentNavigation(client, input)).resolves.toEqual({
    error: 'That record could not be found.',
  });
});

it('resolves only loaded pane records and omits raw routes and unrelated query parameters', async () => {
  jest.mocked(referenceDetails).mockResolvedValue({
    title: 'Student fixture', fields: [{ label: 'Year level', value: '10' }],
  });
  const result = await describeOtherPanes(client, [
    { href: `/students/${id}?ignored=outside-context`, ready: true },
    { href: `/sessions/${id}?paneSection=staff`, ready: false },
    { href: 'https://example.test', ready: true },
  ]);
  expect(result).toMatchObject([
    { page: 'Students', status: 'open', record: { entity: { type: 'student', id, label: 'Student fixture' } } },
    { page: 'Sessions', status: 'loading', section: 'staff' },
  ]);
  expect(JSON.stringify(result)).not.toContain('outside-context');
  expect(referenceDetails).toHaveBeenCalledTimes(1);
});
