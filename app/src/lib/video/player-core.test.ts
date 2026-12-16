import { describe, expect, it } from 'vitest';

import { inlineEmbedUrl, nextRotationCount, playerHtml } from './player-core';

describe('inlineEmbedUrl', () => {
  it('plays the parser’s YouTube and Vimeo embeds inline', () => {
    expect(inlineEmbedUrl('https://www.youtube.com/embed/W2R83qKWSfo')).toBe(
      'https://www.youtube.com/embed/W2R83qKWSfo?playsinline=1',
    );
    expect(inlineEmbedUrl('https://player.vimeo.com/video/76979871')).toBe(
      'https://player.vimeo.com/video/76979871?playsinline=1',
    );
  });

  it('plays StreamYard On-Air and recording embeds as stored, with no extra parameter (T598)', () => {
    expect(inlineEmbedUrl('https://streamyard.com/watch/JBaF5N9QfRq5?embed=true')).toBe(
      'https://streamyard.com/watch/JBaF5N9QfRq5?embed=true',
    );
    expect(inlineEmbedUrl('https://embed.streamyard.com/ey6dvnxpnz52')).toBe('https://embed.streamyard.com/ey6dvnxpnz52');
  });

  it('refuses a StreamYard watch page that is not the embed, and look-alikes', () => {
    expect(inlineEmbedUrl('https://streamyard.com/watch/JBaF5N9QfRq5')).toBeNull();
    expect(inlineEmbedUrl('https://streamyard.com/watch/JBaF5N9QfRq5?embed=true"><script>')).toBeNull();
    expect(inlineEmbedUrl('https://streamyard.com.evil.example/watch/JBaF5N9QfRq5?embed=true')).toBeNull();
    expect(inlineEmbedUrl('https://embed.streamyard.com/ey6dvnxpnz52/../x')).toBeNull();
  });

  it('refuses anything else, Zoom and javascript: included', () => {
    expect(inlineEmbedUrl('https://zoom.us/j/123456789')).toBeNull();
    expect(inlineEmbedUrl('javascript:alert(1)')).toBeNull();
    expect(inlineEmbedUrl('https://evil.example/embed/W2R83qKWSfo')).toBeNull();
    expect(inlineEmbedUrl('https://www.youtube.com/embed/W2R83qKWSfo"><script>')).toBeNull();
    expect(inlineEmbedUrl(null)).toBeNull();
  });
});

describe('playerHtml', () => {
  it('escapes the title', () => {
    const html = playerHtml('https://player.vimeo.com/video/76979871', '"><script>x</script>');
    expect(html).not.toContain('<script>x');
  });
});

describe('nextRotationCount', () => {
  it('unlocks on the first player and locks after the last', () => {
    let c = nextRotationCount(0, 'mount');
    expect(c).toEqual({ count: 1, action: 'unlock' });
    c = nextRotationCount(c.count, 'mount');
    expect(c.action).toBeNull();
    c = nextRotationCount(c.count, 'unmount');
    expect(c.action).toBeNull();
    c = nextRotationCount(c.count, 'unmount');
    expect(c).toEqual({ count: 0, action: 'lock' });
    expect(nextRotationCount(0, 'unmount')).toEqual({ count: 0, action: null });
  });
});
