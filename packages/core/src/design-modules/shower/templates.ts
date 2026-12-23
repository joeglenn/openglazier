import type { Template } from '../../design-engine/spi.js';
import type { ShowerInput } from './schema.js';

// SYNTHETIC starting points; every size is edited on site. TODO(real-data): the owner's usual jobs.
const IN = 8128;
const m = (inches: number) => ({ valueTicks: inches * IN, accuracy: 'accurate' as const });
const widths = (inches: number) => ({
  widthTop: m(inches),
  widthMid: m(inches),
  widthBottom: m(inches),
});

const BASE: ShowerInput = {
  layout: 'inline',
  system: 'frameless',
  glass: { type: 'clear', thicknessTicks: (3 * IN) / 8 },
  elements: [],
  opening: { ...widths(60), finishedHeightTicks: 72 * IN },
  edgework: 'flat-polish',
  nibs: [],
};

const DOOR_LEFT = { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' } as const;
const PANEL = { kind: 'fixed', id: 'p1' } as const;

export const SHOWER_TEMPLATES: readonly Template<ShowerInput>[] = [
  {
    id: 'inline-door',
    name: 'Door only',
    input: { ...BASE, elements: [DOOR_LEFT], opening: { ...BASE.opening, ...widths(30) } },
  },
  {
    id: 'door-panel',
    name: 'Inline door + panel',
    input: { ...BASE, elements: [DOOR_LEFT, PANEL] },
  },
  {
    id: 'door-panel-return-90',
    name: '90° corner: door + panel + return',
    input: {
      ...BASE,
      layout: 'corner-90',
      elements: [DOOR_LEFT, PANEL, { kind: 'return', id: 'r1', depth: m(36), angleDeg: 90 }],
    },
  },
  {
    id: 'neo-angle',
    name: 'Neo-angle',
    input: {
      ...BASE,
      layout: 'neo-angle',
      elements: [
        { kind: 'return', id: 'r1', depth: m(24), angleDeg: 135 },
        { kind: 'door', id: 'd1', hingeOn: 'glass', hingeSide: 'left' },
        { kind: 'return', id: 'r2', depth: m(24), angleDeg: 135 },
      ],
      opening: { ...BASE.opening, ...widths(24) },
    },
  },
  {
    id: 'sliding-bypass',
    name: 'Bypass slider',
    input: {
      ...BASE,
      system: 'sliding-bypass',
      elements: [
        { kind: 'slider', id: 's1' },
        { kind: 'slider', id: 's2' },
      ],
    },
  },
  {
    id: 'sliding-barn',
    name: 'Barn slider',
    input: {
      ...BASE,
      system: 'sliding-barn',
      elements: [{ kind: 'slider', id: 's1' }],
      opening: { ...BASE.opening, ...widths(36) },
    },
  },
  {
    id: 'knee-wall-notched',
    name: 'Knee wall + bench (triple notch)',
    input: {
      ...BASE,
      elements: [DOOR_LEFT, PANEL],
      kneeWall: {
        side: 'right',
        height: m(36),
        thickness: m(4.5),
        steps: [
          { height: m(20), thickness: m(10) },
          { height: m(12), thickness: m(16) },
        ],
      },
    },
  },
  {
    id: 'steam-transom',
    name: 'Steam shower (transom)',
    input: {
      ...BASE,
      elements: [DOOR_LEFT, PANEL, { kind: 'transom', id: 't1', height: m(12) }],
    },
  },
  {
    id: 'steam-transom-operable',
    name: 'Steam shower (pivoting transom over the door)',
    input: {
      ...BASE,
      elements: [
        DOOR_LEFT,
        PANEL,
        { kind: 'transom', id: 't1', height: m(12), overId: 'd1', operable: true },
      ],
    },
  },
];
