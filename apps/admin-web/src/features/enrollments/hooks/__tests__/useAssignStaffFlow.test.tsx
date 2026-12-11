import { act, renderHook } from '@testing-library/react';
import type { Tables } from '@altitutor/shared';
import { useToast } from '@altitutor/ui';
import { useAssignStaffFlow } from '../useAssignStaffFlow';
import { adelaideCalendarDate } from '../../utils/enrollmentStartDates';

jest.mock('@altitutor/ui', () => ({ useToast: jest.fn() }));

it('saves Class assignments serially and leaves only incomplete Classes selected for retry', async () => {
  const toast = jest.fn();
  jest.mocked(useToast).mockReturnValue({ toast, dismiss: jest.fn() });
  let finishFirst: () => void = () => undefined;
  const first = new Promise<void>((resolve) => { finishFirst = resolve; });
  const onAssign = jest.fn()
    .mockReturnValueOnce(first)
    .mockRejectedValueOnce(new Error('Staff coverage changed'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(undefined);
  const selectIncompleteClasses = jest.fn();
  const onClose = jest.fn();
  const { result, rerender } = renderHook(({ ids }) => useAssignStaffFlow({
    isOpen: true,
    context: 'staff',
    onAssign,
    currentStaffId: 'operator',
    staff: { id: 'staff' } as Tables<'staff'>,
    selectedStaffIds: [],
    selectedClassIds: ids,
    assignmentDate: adelaideCalendarDate(new Date()),
    selectIncompleteClasses,
    onClose,
  }), { initialProps: { ids: ['first', 'second', 'third'] } });

  await act(async () => {
    const assigning = result.current.handleConfirm();
    expect(onAssign).toHaveBeenCalledTimes(1);
    finishFirst();
    await assigning;
  });

  expect(onAssign.mock.calls.map(([request]) => request.classId)).toEqual(['first', 'second', 'third']);
  expect(selectIncompleteClasses).toHaveBeenCalledWith(['second']);
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('2 of 3') }));
  expect(onClose).not.toHaveBeenCalled();

  rerender({ ids: ['second'] });
  await act(async () => { await result.current.handleConfirm(); });
  expect(onAssign).toHaveBeenLastCalledWith(expect.objectContaining({ classId: 'second' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
