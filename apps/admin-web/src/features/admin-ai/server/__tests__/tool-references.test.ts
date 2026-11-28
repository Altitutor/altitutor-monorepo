import { toolReferenceCandidates } from '../tool-references';
import { readAgentToolParts } from '../../chat-content';

jest.mock('server-only', () => ({}));

const id = '10000000-0000-0000-0000-000000000001';
const classId = '20000000-0000-0000-0000-000000000001';

it('finds explicit IDs in joined reporting rows and ignores an ambiguous id', () => {
  expect(toolReferenceCandidates('query_admin_reporting', {
    sql: 'select * from admin_reporting.classes c join admin_reporting.students s on false',
  }, { result: { rows: [{ id, class_id: classId, student_id: id }] } })).toEqual([
    { type: 'student', id }, { type: 'class', id: classId },
  ]);
});

it('keeps verified row references even when no separate tagging tool ran', () => {
  const entity = { type: 'class', id: classId, label: 'Year 12 Biology' };
  const result = readAgentToolParts([{
    type: 'dynamic-tool', toolName: 'query_admin_reporting', state: 'output-available', toolCallId: 'query',
    input: { sql: 'select id from admin_reporting.classes' },
    output: { result: { returnedRows: 1 }, references: [{ entity }] },
  }]);
  expect(result.entities).toEqual([entity]);
});
