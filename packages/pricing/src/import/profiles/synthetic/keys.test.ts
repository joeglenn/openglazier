import { EDGEWORK_KINDS } from '@openglazier/core/geometry';
import { describe, expect, it } from 'vitest';
import { bowRiverProfile } from './bow-river.js';
import { prairieProfile } from './prairie.js';

describe('SYNTHETIC profiles', () => {
  it('map edgework to the keys the engine prices: edge:<EdgeworkKind>', () => {
    const edges = [prairieProfile, bowRiverProfile]
      .flatMap((p) => p.tables.flatMap((t) => ('keyMap' in t ? Object.values(t.keyMap) : [])))
      .filter((k) => k.startsWith('edge:'));
    expect(edges).toContain('edge:pencil');
    const kinds: readonly string[] = EDGEWORK_KINDS;
    expect(edges.filter((k) => !kinds.includes(k.slice('edge:'.length)))).toEqual([]);
  });
});
