import assert from 'node:assert/strict';
import test from 'node:test';

import { getEffectiveSearchScopes, groupSearchResults, resourceSearchItem, searchPages, toggleSearchScope } from './search-model';

test('subject-qualified codes include resource scopes even when a different scope is selected', () => {
  assert.deepEqual(getEffectiveSearchScopes(['pages'], '12CHEM 2.2'), ['pages', 'topics', 'files', 'flashcards']);
  assert.deepEqual(getEffectiveSearchScopes(['pages'], 'session'), ['pages']);
});

test('scope selection can add, remove, and reset scopes', () => {
  const all = getEffectiveSearchScopes([], '');
  assert.deepEqual(toggleSearchScope(all, 'files'), ['files']);
  assert.deepEqual(toggleSearchScope(['files'], 'classes'), ['files', 'classes']);
  assert.deepEqual(toggleSearchScope(['files'], 'files'), all);
});

test('search page shortcuts rank direct matches and keep excluded workflows out', () => {
  assert.equal(searchPages('classes')[0]?.destination.href, '/classes');
  assert.equal(searchPages('dashboard')[0]?.destination.href, '/');
  assert.deepEqual(searchPages('interviews'), []);
  assert.deepEqual(groupSearchResults(['classes'], 'classes', []), []);
});

test('subject pages appear in empty suggestions and match each tutor-facing name', () => {
  const subjects = [{
    id: 'chemistry',
    name: 'Stage 2 Chemistry',
    short_name: '12CHEM',
    long_name: 'Year 12 Chemistry',
    curriculum: 'SACE' as const,
  }];
  const href = { pathname: '/resource-subject/[subjectId]', params: { subjectId: 'chemistry' } };

  assert.deepEqual(searchPages('', subjects).find(({ id }) => id === 'subject-page-chemistry')?.destination.href, href);
  for (const query of ['12chem', 'Stage 2 Chemistry', 'Year 12 Chemistry']) {
    const [group] = groupSearchResults(['pages'], query, [], subjects);
    assert.equal(group?.scope, 'pages');
    assert.deepEqual(group?.items[0]?.destination.href, href);
  }
  assert.deepEqual(groupSearchResults(['classes'], '12chem', [], subjects), []);
});

const chemistry = {
  id: 'chem', short_name: '12CHEM', name: 'Chemistry', long_name: null, color: '#225555', curriculum: null,
  created_at: null, discipline: null, level: null, updated_at: null, year_level: null,
};
const topicRows = [
  { id: 'root', parent_id: null, subject_id: 'chem', code: '1', name: 'Matter', index: 0 },
  { id: 'child', parent_id: 'root', subject_id: 'chem', code: '1.1', name: 'Atoms', index: 0 },
  { id: 'grandchild', parent_id: 'child', subject_id: 'chem', code: '1.1.1', name: 'Isotopes', index: 0 },
  { id: 'different-root', parent_id: null, subject_id: 'chem', code: '2', name: 'Isotope applications', index: 1 },
];

test('a nested topic retains its ancestors and opens the native topic directly', () => {
  const topic = topicRows[2];
  const item = resourceSearchItem({ type: 'topic', id: topic.id, data: { ...topic, created_at: null, created_by: null, updated_at: null, subject: chemistry } },
    new Map(topicRows.map((row) => [row.id, row])));
  assert.deepEqual(item?.parents, ['Topics', 'Chemistry', '1 Matter', '1.1 Atoms']);
  assert.equal(item?.color, '#225555');
  assert.deepEqual(item?.destination.href, {
    pathname: '/resource-topic/[topicId]', params: { topicId: 'grandchild', subjectId: 'chem' },
  });
});

test('a subject opens its resource page directly', () => {
  const item = resourceSearchItem({ type: 'subject', id: chemistry.id, data: chemistry });
  assert.deepEqual(item?.destination.href, {
    pathname: '/resource-subject/[subjectId]', params: { subjectId: 'chem' },
  });
});

test('a matching file retains its subject and topic path and opens the existing native resource route', () => {
  const child = topicRows[1];
  const [group] = groupSearchResults(['files'], 'Atoms', [{
    type: 'file', id: 'file', data: {
      id: 'file', topic_id: child.id, topic: child, subject: chemistry, code: '1.1N.1', filename: 'Atoms.pdf', type: 'NOTES',
    },
  }], [], new Map(topicRows.map((row) => [row.id, row])));
  const file = group?.items[0];
  assert.deepEqual(file?.parents, ['Files', 'Chemistry', '1 Matter', '1.1 Atoms']);
  assert.equal(file?.kind, 'file');
  assert.equal(file?.title, '1.1N.1 Notes');
  assert.deepEqual(file?.destination.href, { pathname: '/resource-file/[fileId]', params: { fileId: 'file' } });
});
