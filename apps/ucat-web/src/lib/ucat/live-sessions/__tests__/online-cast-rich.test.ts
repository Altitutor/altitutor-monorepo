import { parseOnlineCastRich } from '../online-cast-rich';

it('DEV-598 accepts bounded answer-free formatting and mathematical notation', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'All clinicians', marks: [{ type: 'bold' }] }, { type: 'inlineMath', attrs: { latex: 'x^2' } }] }] };
  expect(parseOnlineCastRich(doc)).toEqual(doc);
});

it('DEV-598 rejects image URLs, embeds, answer metadata and excessive nesting', () => {
  expect(parseOnlineCastRich({ type: 'image', attrs: { src: 'https://example.com/image.png' } })).toBeNull();
  expect(parseOnlineCastRich({ type: 'iframe', attrs: { src: 'https://example.com/video' } })).toBeNull();
  expect(parseOnlineCastRich({ type: 'text', text: 'Every clinician is trained.', correct: true })).toBeNull();
  expect(parseOnlineCastRich({ type: 'text', text: 'Read more', marks: [{ type: 'link', attrs: { href: 'https://example.com/' } }] })).toBeNull();
  let nested: unknown = { type: 'text', text: 'Question' };
  for (let i = 0; i < 18; i += 1) nested = { type: 'doc', content: [nested] };
  expect(parseOnlineCastRich(nested)).toBeNull();
});
