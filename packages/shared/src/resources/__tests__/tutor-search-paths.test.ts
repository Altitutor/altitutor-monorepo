import { getTutorSearchTopicPath, getTutorTopicAncestors, type TutorSearchEntity, type TutorSearchPathTopic } from '../tutor-entity-search';

const subject = { id: 'chem', short_name: '12CHEM', name: 'Chemistry', long_name: null, color: '#225555', curriculum: null };
const root = { id: 'root', parent_id: null, subject_id: 'chem', code: '1', name: 'Matter' };
const child = { id: 'child', parent_id: 'root', subject_id: 'chem', code: '1.1', name: 'Atoms' };
const topics = new Map<string, TutorSearchPathTopic>([[root.id, root], [child.id, child]]);
const file: TutorSearchEntity = {
  type: 'file',
  id: 'notes',
  data: { id: 'notes', topic_id: child.id, topic: child, subject, code: '1.1N.1', filename: 'Atoms.pdf', type: 'NOTES' },
};

it('gives file results an ordered root-to-topic ancestry', () => {
  expect(getTutorSearchTopicPath(file, topics)).toEqual([
    { id: 'root', code: '1', name: 'Matter' },
    { id: 'child', code: '1.1', name: 'Atoms' },
  ]);
});

it('keeps the file topic when the result outlasts its ancestor lookup', () => {
  expect(getTutorSearchTopicPath(file, new Map())).toEqual([child]);
});

it('stops at cycles and never includes a topic belonging to another subject', () => {
  const cyclic = new Map<string, TutorSearchPathTopic>([[root.id, { ...root, parent_id: child.id }], [child.id, child]]);
  expect(getTutorTopicAncestors(cyclic, 'chem', root.id, child.id)).toEqual([{ id: 'root', code: '1', name: 'Matter' }]);
  const foreign = new Map<string, TutorSearchPathTopic>([[root.id, { ...root, subject_id: 'math' }], [child.id, child]]);
  expect(getTutorSearchTopicPath(file, foreign)).toEqual([{ id: 'child', code: '1.1', name: 'Atoms' }]);
});
