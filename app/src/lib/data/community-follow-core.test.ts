import { describe, expect, it } from 'vitest';

import { followFiledTopic } from './community-follow-core';

describe('followFiledTopic (T595)', () => {
  it('moves to the real topic while the topic screen is in front', () => {
    expect(followFiledTopic('graphrag', 'demo-topic-graphrag', true)).toBe(true);
  });

  it('never moves once the person has gone elsewhere, however late the acknowledgement', () => {
    expect(followFiledTopic('graphrag', 'demo-topic-graphrag', false)).toBe(false);
  });

  it('stays put for the same topic or a post with no topic', () => {
    expect(followFiledTopic('graphrag', 'graphrag', true)).toBe(false);
    expect(followFiledTopic('', 'graphrag', true)).toBe(false);
  });
});
