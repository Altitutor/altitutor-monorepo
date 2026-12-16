import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/shared/test-utils';
import { MeetingEntitySearchAdd } from '../MeetingEntitySearchAdd';
import { studentsApi } from '@/features/students/api/students';

jest.mock('@/features/students/api/students', () => ({ studentsApi: { listMinimal: jest.fn(), liveUcatRosterCandidates: jest.fn() } }));
const online = { id: '10000000-0000-0000-0000-000000000005', first_name: 'Edward', last_name: 'Lee', status: null };
const active = { id: '10000000-0000-0000-0000-000000000001', first_name: 'Alice', last_name: 'Williams', status: 'ACTIVE' };
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; Element.prototype.scrollIntoView = jest.fn(); });
beforeEach(() => { jest.clearAllMocks(); jest.mocked(studentsApi.liveUcatRosterCandidates).mockResolvedValue([online] as never); jest.mocked(studentsApi.listMinimal).mockResolvedValue({ students: [active], total: 1 } as never); });
it('DEV-598 lets AdminStaff choose a new online student in the live UCAT picker', async () => {
  const onPick = jest.fn().mockResolvedValue(undefined);
  renderWithProviders(<MeetingEntitySearchAdd kind="student" placeholder="Search students…" scope="class-session" existingIds={[]} liveUcatSessionId="50000000-0000-0000-0000-000000000005" onPick={onPick} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add to this session (student)' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Edward Lee' }));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: online.id }));
});
it('DEV-598 falls back to in-person search when the UCAT session is not live', async () => {
  jest.mocked(studentsApi.liveUcatRosterCandidates).mockResolvedValue(null);
  const onPick = jest.fn().mockResolvedValue(undefined);
  renderWithProviders(<MeetingEntitySearchAdd kind="student" placeholder="Search students…" scope="class-session" existingIds={[]} liveUcatSessionId="50000000-0000-0000-0000-000000000005" onPick={onPick} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add to this session (student)' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Alice Williams' }));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: active.id }));
});
it('DEV-598 keeps the ordinary session picker on its in-person search', async () => {
  const onPick = jest.fn().mockResolvedValue(undefined);
  renderWithProviders(<MeetingEntitySearchAdd kind="student" placeholder="Search students…" scope="class-session" existingIds={[]} onPick={onPick} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add to this session (student)' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Alice Williams' }));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: active.id }));
  expect(screen.queryByRole('option', { name: 'Edward Lee' })).not.toBeInTheDocument();
});
