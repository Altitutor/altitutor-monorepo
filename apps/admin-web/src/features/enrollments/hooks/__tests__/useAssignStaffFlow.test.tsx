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
  const selectIncompleteTargets = jest.fn();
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
    selectIncompleteTargets,
    onClose,
  }), { initialProps: { ids: ['first', 'second', 'third'] } });

  await act(async () => {
    const assigning = result.current.handleConfirm();
    expect(onAssign).toHaveBeenCalledTimes(1);
    finishFirst();
    await assigning;
  });

  expect(onAssign.mock.calls.map(([request]) => request.classId)).toEqual(['first', 'second', 'third']);
  expect(selectIncompleteTargets).toHaveBeenCalledWith(['second']);
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('2 of 3') }));
  expect(onClose).not.toHaveBeenCalled();

  rerender({ ids: ['second'] });
  await act(async () => { await result.current.handleConfirm(); });
  expect(onAssign).toHaveBeenLastCalledWith(expect.objectContaining({ classId: 'second' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});


it('preserves successful Class-side Staff selections and retries only the unresolved Staff member', async () => {
  const toast = jest.fn();
  jest.mocked(useToast).mockReturnValue({ toast, dismiss: jest.fn() });
  const onAssign = jest.fn()
    .mockRejectedValueOnce(new Error('Staff became unavailable'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(undefined);
  const selectIncompleteTargets = jest.fn();
  const onClose = jest.fn();
  const { result, rerender } = renderHook(({ ids }) => useAssignStaffFlow({
    isOpen: true,
    context: 'class',
    onAssign,
    currentStaffId: 'operator',
    classData: { id: 'class' } as Tables<'classes'>,
    selectedStaffIds: ids,
    selectedClassIds: [],
    assignmentDate: adelaideCalendarDate(new Date()),
    selectIncompleteTargets,
    onClose,
  }), { initialProps: { ids: ['unavailable', 'available'] } });

  await act(async () => { await result.current.handleConfirm(); });
  expect(onAssign.mock.calls.map(([request]) => request.staffId)).toEqual(['unavailable', 'available']);
  expect(selectIncompleteTargets).toHaveBeenCalledWith(['unavailable']);
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('1 of 2 Staff') }));
  expect(onClose).not.toHaveBeenCalled();

  rerender({ ids: ['unavailable'] });
  await act(async () => { await result.current.handleConfirm(); });
  expect(onAssign).toHaveBeenLastCalledWith(expect.objectContaining({ staffId: 'unavailable' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
