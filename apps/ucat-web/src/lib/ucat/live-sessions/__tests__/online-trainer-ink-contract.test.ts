import { onlineCastSnapshot } from '../online-cast-contract';
import { onlineCastInk } from '../online-cast-ink-contract';

it('DEV-598 accepts a server-mapped trainer option index but rejects a private keyword ID', () => {
  const snapshot = { status: 'presented', generation: 3, revision: 8, blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074', content: { stem: 'The clinician was careful.', prompt: 'Place each word in its sentence.', options: ['apple', 'zeal'], stemRich: null, promptRich: null, optionsRich: [null, null] }, ink: { generation: 3, blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074', strokes: [{ region: 'option:1', tool: 'pen', colour: '#2563eb', points: [{ x: 0.2, y: 0.4 }] }] } };
  expect(onlineCastSnapshot.safeParse(snapshot).success).toBe(true);
  const privateInk = { ...snapshot.ink, strokes: [{ ...snapshot.ink.strokes[0], region: 'option:kw1' }] };
  expect(onlineCastInk.safeParse(privateInk).success).toBe(false);
  expect(onlineCastSnapshot.safeParse({ ...snapshot, ink: privateInk }).success).toBe(false);
  expect(onlineCastSnapshot.safeParse({ ...snapshot, content: { ...snapshot.content, optionIds: ['kw2', 'kw1'] } }).success).toBe(false);
});
