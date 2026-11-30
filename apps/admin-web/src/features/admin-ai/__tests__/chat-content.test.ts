import { dataset } from '@/features/admin-mcp/server/catalog';
import { describeAgentTool, readAgentToolParts, readComposer } from '../chat-content';

it('resolves the qualified dataset names the Agent tool asks for', () => {
  expect(dataset('admin_reporting.students')).toBe(dataset('students'));
});

it('extracts unique entity chips in order while preserving the text of the composer', () => {
  const first = { type: 'student', id: '00000000-0000-0000-0000-000000000001', label: 'Fixture student' };
  const second = { type: 'task', id: '00000000-0000-0000-0000-000000000002', label: 'Fixture task' };
  const mention = (attrs: typeof first) => ({ type: 'mention', attrs });
  const document = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Compare ' }, mention(first)] },
      { type: 'paragraph', content: [mention(second), null, mention(first)] },
    ],
  };
  expect(readComposer(document)).toEqual({
    text: 'Compare @Fixture student\n@Fixture task@Fixture student',
    mentions: [first, second],
  });
});

it('summarizes the selected dataset and result size without keeping SQL or raw rows', () => {
  const sql = 'select count(*) from admin_reporting.students where id = \'private\'';
  expect(describeAgentTool('query_admin_reporting', { sql })).toBe('Count records in students');
  expect(readAgentToolParts([{
    type: 'dynamic-tool',
    toolName: 'query_admin_reporting',
    toolCallId: 'report',
    state: 'output-available',
    input: { sql },
    output: { result: { returnedRows: 1, rows: [{ test: 'private' }] } },
  }])).toEqual({
    entities: [],
    activities: [{ id: 'report', label: 'Count records in students', state: 'done', count: 1 }],
  });
});
