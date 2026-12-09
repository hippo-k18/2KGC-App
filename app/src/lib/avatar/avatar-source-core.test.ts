import { describe, expect, it } from 'vitest';

import {
  companyKey,
  EMPTY_LOOKUP,
  headshotTable,
  isShowableUri,
  logoTable,
  resolveAvatar,
  type AvatarLookup,
} from './avatar-source-core';

const PHOTO =
  'https://firebasestorage.googleapis.com/v0/b/b/o/avatars%2Fu1%2F1.jpg?alt=media&token=t';
const HEADSHOT =
  'https://firebasestorage.googleapis.com/v0/b/b/o/speakers%2Fs1%2Fphoto.jpg?alt=media&token=t';
const LOGO =
  'https://firebasestorage.googleapis.com/v0/b/b/o/sponsors%2Fx%2Flogo.png?alt=media&token=t';

const samples = new Set(['demo-u-01', 'demo-sp-01']);
const hasSample = (id: string) => samples.has(id);

const lookup: AvatarLookup = {
  headshots: new Map([['u1', HEADSHOT]]),
  logos: logoTable(
    [
      { id: 'acme', name: 'Acme Graph, Inc.', logoURL: LOGO },
      { id: 'demo-spn-quillmesh', name: 'Quillmesh' },
    ],
    (id) => id === 'demo-spn-quillmesh',
  ),
};

describe('resolveAvatar: the order', () => {
  it('a real photo beats everything', () => {
    expect(
      resolveAvatar({ id: 'u1', photoURL: PHOTO, company: 'Acme Graph' }, lookup, hasSample),
    ).toEqual({
      kind: 'photo',
      uri: PHOTO,
    });
    // Even for a sample person, a real URL on the record is what they chose.
    expect(resolveAvatar({ id: 'demo-u-01', photoURL: PHOTO }, lookup, hasSample).kind).toBe(
      'photo',
    );
  });

  it('then the stock portrait, for a sample person only', () => {
    expect(resolveAvatar({ id: 'demo-u-01', company: 'Quillmesh' }, lookup, hasSample)).toEqual({
      kind: 'sample',
      id: 'demo-u-01',
    });
    expect(resolveAvatar({ id: 'demo-sp-01' }, lookup, hasSample)).toEqual({
      kind: 'sample',
      id: 'demo-sp-01',
    });
  });

  it('never gives a real person a stock portrait', () => {
    // A real uid that is not `demo-` never reaches the sample table, whatever it holds.
    expect(resolveAvatar({ id: 'u9' }, lookup, () => true)).toEqual({
      kind: 'graph',
    });
  });

  it('then the speaker headshot of an attendee who also speaks', () => {
    expect(resolveAvatar({ id: 'u1', company: 'Acme Graph' }, lookup, hasSample)).toEqual({
      kind: 'headshot',
      uri: HEADSHOT,
    });
  });

  it('then the company logo, matched loosely by name', () => {
    expect(resolveAvatar({ id: 'u2', company: 'acme graph' }, lookup, hasSample)).toEqual({
      kind: 'logo',
      logo: { uri: LOGO },
    });
  });

  it('keeps sample logos for sample people and real logos for real people', () => {
    // A real attendee at a company sharing a name with an invented sponsor.
    expect(resolveAvatar({ id: 'u3', company: 'Quillmesh' }, lookup, hasSample)).toEqual({
      kind: 'graph',
    });
    // A sample person with no portrait falls to the sample logo.
    expect(resolveAvatar({ id: 'demo-u-99', company: 'Quillmesh' }, lookup, hasSample)).toEqual({
      kind: 'logo',
      logo: { sampleId: 'demo-spn-quillmesh', sample: true },
    });
    // ...but never to a real company's logo.
    expect(resolveAvatar({ id: 'demo-u-99', company: 'Acme Graph' }, lookup, hasSample)).toEqual({
      kind: 'graph',
    });
  });

  it('falls back to the graph', () => {
    expect(resolveAvatar({ id: 'u4', company: 'Nobody Co' }, lookup, hasSample)).toEqual({
      kind: 'graph',
    });
    expect(resolveAvatar({}, EMPTY_LOOKUP, hasSample)).toEqual({
      kind: 'graph',
    });
  });

  it('ignores a photo it cannot show', () => {
    for (const bad of ['', '   ', 'javascript:alert(1)', 'data:image/png;base64,xx', 'not a url']) {
      expect(resolveAvatar({ id: 'u4', photoURL: bad }, lookup, hasSample).kind).toBe('graph');
    }
  });
});

describe('companyKey', () => {
  it('folds case, accents, punctuation, & and legal suffixes', () => {
    expect(companyKey('Lattice & Lark, Inc.')).toBe('lattice and lark');
    expect(companyKey('lattice and lark')).toBe('lattice and lark');
    expect(companyKey('Société Générale SA')).toBe('societe generale');
    expect(companyKey('  ACME   corp ')).toBe('acme');
  });

  it('keeps a name that is only a suffix word', () => {
    expect(companyKey('Company')).toBe('company');
  });

  it('is empty for nothing usable', () => {
    expect(companyKey(undefined)).toBe('');
    expect(companyKey('  ,, ')).toBe('');
  });
});

describe('tables', () => {
  it('logoTable: first logo for a name wins, and a logo-less org adds nothing', () => {
    const t = logoTable(
      [
        { id: 'a', name: 'Acme' },
        { id: 'b', name: 'ACME', logoURL: LOGO },
        { id: 'c', name: 'Acme Inc', logoURL: 'https://example.com/other.png' },
        { id: 'demo-x', name: 'Sample Co' },
      ],
      () => false,
    );
    expect(t.get('acme')).toEqual({ uri: LOGO });
    expect(t.has('sample')).toBe(false);
  });

  it('headshotTable: only linked, real speakers with a usable photo', () => {
    const t = headshotTable([
      { id: 's1', userId: 'u1', photoURL: HEADSHOT },
      { id: 's2', photoURL: HEADSHOT },
      { id: 'demo-sp-01', userId: 'u5', photoURL: HEADSHOT },
      { id: 's3', userId: 'u6', photoURL: '' },
    ]);
    expect([...t.entries()]).toEqual([['u1', HEADSHOT]]);
  });

  it('isShowableUri', () => {
    expect(isShowableUri(PHOTO)).toBe(true);
    expect(isShowableUri('file:///tmp/a.jpg')).toBe(true);
    expect(isShowableUri('ftp://x')).toBe(false);
    expect(isShowableUri(undefined)).toBe(false);
  });
});
