import { handleStaffAbsenceOperation } from '../handle-operation';

export async function POST(request: Request) {
  return handleStaffAbsenceOperation(request, 'undo');
}
