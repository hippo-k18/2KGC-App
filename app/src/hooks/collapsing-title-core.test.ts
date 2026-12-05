import { describe, expect, it } from 'vitest';

import {
  COMPACT_BAR,
  COMPACT_TITLE_SIZE,
  LARGE_TITLE_SIZE,
  MORPH_DISTANCE,
  canCollapse,
  collapseDistance,
  collapseProgress,
  titleFrame,
  type TitleGeometry,
} from './collapsing-title-core';

describe('collapseDistance', () => {
  it('is the open height less the 44pt bar, never negative', () => {
    expect(collapseDistance(53)).toBe(9);
    expect(collapseDistance(30)).toBe(0);
    expect(collapseDistance(Number.NaN)).toBe(0);
  });
});

describe('canCollapse', () => {
  it('needs room for the whole morph plus twice the distance to switch on', () => {
    expect(canCollapse(false, MORPH_DISTANCE + 39, 20)).toBe(false);
    expect(canCollapse(false, MORPH_DISTANCE + 40, 20)).toBe(true);
  });
  it('stays on once collapsed, when the range has lost one distance', () => {
    expect(canCollapse(true, MORPH_DISTANCE + 20, 20)).toBe(true);
    expect(canCollapse(true, MORPH_DISTANCE + 19, 20)).toBe(false);
  });
  it('never collapses a header with nothing to collapse', () => {
    expect(canCollapse(false, 500, 0)).toBe(false);
  });
});

describe('collapseProgress', () => {
  it('runs over the morph distance, not the few points the block shrinks', () => {
    // A 9 pt block used to finish at 9 pt of scroll: the snap the owner saw.
    expect(collapseProgress(9, 9, true)).toBeCloseTo(9 / MORPH_DISTANCE);
    expect(collapseProgress(MORPH_DISTANCE / 2, 9, true)).toBeCloseTo(0.5);
    expect(collapseProgress(MORPH_DISTANCE, 9, true)).toBe(1);
  });
  it('takes between 40 and 60 pt of scroll', () => {
    expect(MORPH_DISTANCE).toBeGreaterThanOrEqual(40);
    expect(MORPH_DISTANCE).toBeLessThanOrEqual(60);
  });
  it('clamps both ends and stays open while collapsing is off', () => {
    expect(collapseProgress(-30, 20, true)).toBe(0);
    expect(collapseProgress(500, 20, true)).toBe(1);
    expect(collapseProgress(80, 20, false)).toBe(0);
    expect(collapseProgress(80, 0, true)).toBe(0);
  });
});

describe('titleFrame', () => {
  const geo: TitleGeometry = {
    width: 393,
    gutter: 20,
    titleWidth: 120,
    titleHeight: 41,
    expanded: 53,
    distance: 9,
  };
  const endScale = COMPACT_TITLE_SIZE / LARGE_TITLE_SIZE;

  it('is the large title untouched at rest', () => {
    const f = titleFrame(0, geo, false);
    expect(f.blockHeight).toBe(53);
    expect(f.large).toEqual({ opacity: 1, scale: 1, translateX: 0, translateY: 0 });
    expect(f.compact.opacity).toBe(0);
    expect(f.eyebrowOpacity).toBe(1);
  });

  it('lands the large title on the compact one, centred in the bar', () => {
    const f = titleFrame(1, geo, false);
    expect(f.blockHeight).toBe(COMPACT_BAR);
    expect(f.large.scale).toBeCloseTo(endScale);
    // Left edge after scaling and moving, plus half the scaled width: centre.
    const centreX = geo.gutter + f.large.translateX + (geo.titleWidth * endScale) / 2;
    expect(centreX).toBeCloseTo(geo.width / 2);
    // Bottom on the block's bottom edge, moved up: centre of the bar.
    const centreY = COMPACT_BAR + f.large.translateY - (geo.titleHeight * endScale) / 2;
    expect(centreY).toBeCloseTo(COMPACT_BAR / 2);
    expect(f.large.opacity).toBe(0);
    expect(f.compact.opacity).toBe(1);
  });

  it('changes a little at a time: no step bigger than 6 percent per point of scroll', () => {
    let prev = titleFrame(0, geo, false);
    for (let offset = 1; offset <= MORPH_DISTANCE + 5; offset++) {
      const f = titleFrame(collapseProgress(offset, geo.distance, true), geo, false);
      expect(Math.abs(f.large.opacity - prev.large.opacity)).toBeLessThan(0.07);
      expect(Math.abs(f.compact.opacity - prev.compact.opacity)).toBeLessThan(0.07);
      expect(Math.abs(f.large.scale - prev.large.scale)).toBeLessThan(0.03);
      expect(Math.abs(f.large.translateX - prev.large.translateX)).toBeLessThan(5);
      expect(Math.abs(f.blockHeight - prev.blockHeight)).toBeLessThanOrEqual(1);
      prev = f;
    }
  });

  it('crossfades only where the two titles overlap', () => {
    const mid = titleFrame(0.5, geo, false);
    expect(mid.large.opacity).toBe(1);
    expect(mid.compact.opacity).toBe(0);
    const late = titleFrame(0.85, geo, false);
    expect(late.large.opacity).toBeGreaterThan(0);
    expect(late.compact.opacity).toBeGreaterThan(0);
  });

  it('under Reduce Motion only crossfades, nothing moves or scales', () => {
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const f = titleFrame(p, geo, true);
      expect(f.large.scale).toBe(1);
      expect(f.large.translateX).toBe(0);
      expect(f.large.translateY).toBe(0);
    }
    expect(titleFrame(0.5, geo, true).large.opacity).toBe(0);
    expect(titleFrame(1, geo, true).compact.opacity).toBe(1);
  });

  it('only scales in place before the title is measured', () => {
    const f = titleFrame(1, { ...geo, titleWidth: 0 }, false);
    expect(f.large.translateX).toBe(0);
    expect(f.large.translateY).toBe(0);
  });
});
