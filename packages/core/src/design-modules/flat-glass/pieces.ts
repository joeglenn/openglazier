import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { BomLine, LabourLine } from '../../design-engine/spi.js';
import { validate, type Measure, type Panel } from '../../design-engine/validation.js';
import { applyFeatures } from '../../geometry/features.js';
import { area } from '../../geometry/measure.js';
import { toTicks } from '../../units/length.js';
import { paramTicks } from '../shower/rules.js';
import type { MeasureInput } from '../shower/schema.js';
import { addCutouts } from './cutouts.js';
import type { FlatGlassInput, Piece, PieceShape } from './schema.js';
import { exactBbox, pieceShape } from './shapes.js';

/** SYNTHETIC install minutes per lite. TODO(real-data): the owner's labour table. */
const LITE_MINUTES = 20;

function measuresOf(s: PieceShape): [string, MeasureInput][] {
  switch (s.kind) {
    case 'rect':
    case 'radius-corners':
      return [
        ['width', s.width],
        ['height', s.height],
      ];
    case 'arch-top':
      return [
        ['width', s.width],
        ['height', s.height],
        ['rise', s.rise],
      ];
    case 'circle':
      return [['diameter', s.diameter]];
    case 'custom':
      return [];
  }
}

/** The glass size for an opening: `clearance` off each dimension (an arch's rise stays). */
function deducted(s: PieceShape, clearance: number): PieceShape {
  const d = (m: MeasureInput) => ({ ...m, valueTicks: toTicks(m.valueTicks - clearance, 'down') });
  switch (s.kind) {
    case 'rect':
    case 'radius-corners':
    case 'arch-top':
      return { ...s, width: d(s.width), height: d(s.height) };
    case 'circle':
      return { ...s, diameter: d(s.diameter) };
    case 'custom':
      return s;
  }
}

const error = (code: string, message: string, panelId: string): Diagnostic => ({
  severity: 'error',
  code,
  message,
  target: { panelId },
});

function piecePanels(piece: Piece, rules: RuleSet, diagnostics: Diagnostic[]): Panel[] {
  const ids =
    piece.qty === 1
      ? [piece.id]
      : Array.from({ length: piece.qty }, (_, i) => `${piece.id}.${String(i + 1)}`);
  const first = ids[0] ?? piece.id;
  const clearance =
    piece.sizeFrom === 'opening' ? paramTicks(rules, 'flat.openingClearanceTicks', diagnostics) : 0;
  const sized = deducted(piece.shape, clearance);
  const outline = pieceShape(sized);
  const tooSmall = measuresOf(sized).some(([k, m]) => k !== 'rise' && m.valueTicks <= 0);
  if (tooSmall || area(outline) === 0) {
    diagnostics.push(error('PANEL_TOO_SMALL', `Piece ${piece.id} has no glass left to cut`, first));
    return [];
  }
  const edgeCount = outline.outer.vertices.length;
  const ew = piece.edgework;
  const edgework = typeof ew === 'string' ? outline.outer.vertices.map(() => ew) : ew;
  if (edgework.length !== edgeCount) {
    diagnostics.push(
      error(
        'EDGEWORK_COUNT_MISMATCH',
        `Piece ${piece.id} has ${String(edgeCount)} edges but ${String(edgework.length)} edgework entries`,
        first,
      ),
    );
    return [];
  }
  for (const d of applyFeatures(outline, piece.features, new Map()).diagnostics) {
    diagnostics.push({ ...d, target: { panelId: first, ...d.target } });
  }
  const holes = piece.features.filter((f) => f.kind === 'hole');
  const cut = addCutouts(outline, piece.cutouts, piece.glass, rules, first, holes);
  diagnostics.push(...cut.diagnostics);
  const box = exactBbox(outline.outer);
  return ids.map((id) => ({
    id,
    role: 'lite',
    shape: cut.shape,
    glass: piece.glass,
    edgework,
    features: piece.features,
    cutSize: { widthTicks: box.maxX - box.minX, heightTicks: box.maxY - box.minY },
  }));
}

/** Lites, mirrors, tabletops, shelves and replacement glass, one panel per unit of `qty`. */
export function solvePieces(
  input: Extract<FlatGlassInput, { mode: 'pieces' }>,
  rules: RuleSet,
): {
  readonly panels: readonly Panel[];
  readonly hardware: readonly BomLine[];
  readonly labour: readonly LabourLine[];
  readonly diagnostics: readonly Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  const panels: Panel[] = [];
  const hardware: BomLine[] = [];
  const measures: Measure[] = [];
  for (const piece of input.pieces) {
    const own = piecePanels(piece, rules, diagnostics);
    panels.push(...own);
    if (piece.grid) {
      hardware.push(...own.map((p) => ({ sku: 'GENERIC-IGU-GRID', qty: 1, panelId: p.id })));
    }
    for (const [k, m] of measuresOf(piece.shape)) {
      measures.push({ id: `${piece.id}.${k}`, label: `${piece.label ?? piece.id} ${k}`, ...m });
    }
  }
  diagnostics.push(...validate(panels, { rules, requiredMeasures: [], measures }));
  const labour = panels.length
    ? [{ code: 'flat.install.lite', minutes: LITE_MINUTES * panels.length }]
    : [];
  return { panels, hardware, labour, diagnostics };
}
