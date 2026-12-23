import { DESIGN_DEFAULT_RULES, DESIGN_MODULES, solveById } from '@openglazier/core/design-modules';
import { describe, expect, it } from 'vitest';
import { writeDxf } from '../dxf/writer.js';
import { buildScene } from './build.js';

const ctx = {
  rules: DESIGN_DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
} as const;
const exit = DESIGN_MODULES.entrance.templates().find((t) => t.id === 'door-2-sidelites-transom');

// Lives in render because core may not import it.
describe('entrance in 3D and DXF', () => {
  it("roadmap exit: the exit template's DXF has 4 CUT outlines; buildScene has door:d1 with 3 fitting:patch boxes", () => {
    const r = solveById('entrance', exit?.input, ctx);
    expect(r.diagnostics).toEqual([]);
    const dxf = writeDxf(r.panels, { includeCutouts: false });
    expect(dxf.match(/LWPOLYLINE\n8\nCUT\n/g)).toHaveLength(4);
    expect(dxf.match(/CIRCLE\n8\nHOLES\n/g)).toHaveLength(5 + 3 + 1 + 1); // d1, transom, s1, s2
    const door = buildScene(r, 'colour').getObjectByName('door:d1');
    const patches: string[] = [];
    door?.traverse((o) => {
      if (o.name.startsWith('fitting:patch:')) patches.push(o.name);
    });
    expect(patches).toEqual(['fitting:patch:d1:0', 'fitting:patch:d1:1', 'fitting:patch:d1:2']);
  });
});
