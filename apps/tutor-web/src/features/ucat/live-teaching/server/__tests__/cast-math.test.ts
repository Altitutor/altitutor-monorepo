/** @jest-environment node */
import sharp from 'sharp'
import { prepareCastMath } from '../cast-math'

it('DEV-598 prepares the allowed question mathematics without discarding image metadata', async () => {
  const result = await prepareCastMath({
    stemRich: null,
    promptRich: { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Find x', marks: [{ type: 'bold' }] }] },
      { type: 'blockMath', attrs: { latex: '\\frac{x+1}{2}=3' } },
      { type: 'image', attrs: { src: 'https://example.com/diagram.png', alt: 'Diagram of a line' } },
    ] },
    optionsRich: [{ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '5' }] }] }],
  })
  const prompt = result.promptRich as { content: { type: string; attrs?: { pdfMathSrc?: string; src?: string; alt?: string }; content?: { text: string; marks: { type: string }[] }[] }[] }
  expect(prompt.content[0].content?.[0]).toEqual({ type: 'text', text: 'Find x', marks: [{ type: 'bold' }] })
  expect(prompt.content[2].attrs).toEqual({ src: 'https://example.com/diagram.png', alt: 'Diagram of a line' })
  const encoded = prompt.content[1].attrs?.pdfMathSrc
  expect(encoded).toMatch(/^data:image\/png;base64,/)
  const metadata = await sharp(Buffer.from(encoded!.split(',')[1], 'base64')).metadata()
  expect(metadata.format).toBe('png')
  expect(metadata.width).toBeGreaterThan(0)
  expect(metadata.height).toBeGreaterThan(0)
  expect(result.stemRich).toBeNull()
  expect(result.optionsRich).toHaveLength(1)
})

it('DEV-598 refuses to present a question when its mathematics cannot be rendered', async () => {
  await expect(prepareCastMath({ stemRich: null, promptRich: { type: 'doc', content: [{ type: 'blockMath', attrs: { latex: '\\notARealCommand' } }] }, optionsRich: [] })).rejects.toThrow('Cast mathematics could not be rendered')
})
