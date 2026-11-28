import { remarkAgentRecords } from '../remark-agent-records';

const entity = { type: 'class' as const, id: '20000000-0000-0000-0000-000000000001', label: 'Year 12 Biology' };

it('links known names in prose and preserves links and code', () => {
  const plain = { type: 'text', value: 'Consider Year 12 Biology.' };
  const code = { type: 'inlineCode', value: entity.label };
  const link = { type: 'link', url: '/classes', children: [{ type: 'text', value: entity.label }] };
  const tree = { type: 'root', children: [plain, code, link] };
  remarkAgentRecords([entity])()(tree);
  expect(tree.children).toEqual([
    { type: 'text', value: 'Consider ' },
    { type: 'link', url: `#agent-entity-class%3A${entity.id}`, children: [{ type: 'text', value: entity.label }] },
    { type: 'text', value: '.' }, code, link,
  ]);
});

it('leaves an ambiguous name in plain text', () => {
  const plain = { type: 'text', value: entity.label };
  const tree = { type: 'root', children: [plain] };
  remarkAgentRecords([entity, { ...entity, id: '20000000-0000-0000-0000-000000000002' }])()(tree);
  expect(tree.children).toEqual([plain]);
});
