import { onlineCastInk, visibleOnlineCastInk } from '../online-cast-ink-contract';
import type { OnlineCastSnapshot } from '../online-cast-contract';

const snapshot: OnlineCastSnapshot = {
  status: 'presented', generation: 3, revision: 8,
  blockId: 'a5980000-0000-4000-8000-000000000073',
  questionId: 'a5980000-0000-4000-8000-000000000074',
  ink: { generation: 3, blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074', strokes: [] },
  content: { stem: 'Every clinician has completed safety training.', prompt: 'Which conclusion follows?', options: ['Every clinician is trained.'], stemRich: null, promptRich: null, optionsRich: [null] },
};
const ink = { generation: 3, blockId: snapshot.blockId, questionId: snapshot.questionId, strokes: [{ region: 'option:0', tool: 'pen', colour: '#2563eb', points: [{ x: 0.2, y: 0.4 }, { x: 0.8, y: 0.6 }] }] };

it('DEV-598 displays bounded ink only for the currently authorized item', () => {
  expect(visibleOnlineCastInk('available', snapshot, ink)).toEqual(ink.strokes);
  expect(visibleOnlineCastInk('available', { ...snapshot, generation: 4 }, ink)).toEqual([]);
  expect(visibleOnlineCastInk('available', { ...snapshot, questionId: 'a5980000-0000-4000-8000-000000000075' }, ink)).toEqual([]);
  expect(visibleOnlineCastInk('unavailable', null, ink)).toEqual([]);
  expect(visibleOnlineCastInk('checking', snapshot, ink)).toEqual([]);
});

it('DEV-598 rejects answer, playback, malformed or out-of-bounds ink data', () => {
  expect(onlineCastInk.safeParse({ ...ink, answer: 'Every clinician is trained.' }).success).toBe(false);
  expect(onlineCastInk.safeParse({ ...ink, playback: { position: 10 } }).success).toBe(false);
  expect(onlineCastInk.safeParse({ ...ink, strokes: [{ region: 'prompt', tool: 'pen', colour: '#2563eb', points: [{ x: 1.1, y: 0.5 }] }] }).success).toBe(false);
  expect(visibleOnlineCastInk('available', snapshot, { ...ink, strokes: [{ region: 'option:1', tool: 'pen', colour: '#2563eb', points: [{ x: 0.5, y: 0.5 }] }] })).toEqual([]);
});
