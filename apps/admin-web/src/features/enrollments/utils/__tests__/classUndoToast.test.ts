import { waitFor } from '@testing-library/react';
import type { ToastInput } from '@altitutor/ui';
import { classUndoToastAction } from '../classUndoToast';

it('offers Retry Undo after a conflicting edit and runs the same action again', async () => {
  const toast = jest.fn<void, [ToastInput]>();
  const undo = jest.fn()
    .mockRejectedValueOnce({ code: '55P03', message: 'A class session is being edited.' })
    .mockResolvedValueOnce(undefined);

  classUndoToastAction(toast, 'Could not undo unenrolment', undo).onClick();
  await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));

  const retry = toast.mock.calls[0][0].action;
  expect(retry?.label).toBe('Retry Undo');
  retry?.onClick();
  expect(undo).toHaveBeenCalledTimes(2);
});

it('omits retry when the enrolment has changed', async () => {
  const toast = jest.fn<void, [ToastInput]>();
  const undo = jest.fn().mockRejectedValue({
    code: '22023', message: 'This enrolment changed or can no longer be undone',
  });

  classUndoToastAction(toast, 'Could not undo enrolment', undo).onClick();
  await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Could not undo enrolment', action: undefined,
  })));
});
