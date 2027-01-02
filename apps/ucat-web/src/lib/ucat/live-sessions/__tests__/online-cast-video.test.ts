import { onlineCastVideoEmbed } from '../online-cast-video';

describe('DEV-598 online video cast', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
    ['https://vimeo.com/123456', 'https://player.vimeo.com/video/123456'],
    ['https://player.vimeo.com/video/123456', 'https://player.vimeo.com/video/123456'],
  ])('produces the supported independent embed for %s', (source, expected) => {
    expect(onlineCastVideoEmbed(source)).toBe(expected);
  });
  it.each([
    'https://youtube.com.example.org/watch?v=dQw4w9WgXcQ',
    'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://user:pass@vimeo.com/123456',
    'https://example.org/video',
    'https://www.youtube.com/watch?v=../../private',
  ])('refuses an untrusted or invalid embed source %s', (source) => {
    expect(onlineCastVideoEmbed(source)).toBeNull();
  });
});
