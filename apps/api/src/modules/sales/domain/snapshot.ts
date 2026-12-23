import {
  QuoteSnapshotSchema,
  type OptionTotals,
  type Presentation,
  type QuoteSnapshot,
} from '@openglazier/contracts';
import type { Money, UnitSystem } from '@openglazier/core/units';

export interface SnapshotInput {
  readonly number: string;
  readonly revNo: number;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
  readonly units: UnitSystem;
  readonly customer: QuoteSnapshot['customer'];
  readonly site: QuoteSnapshot['site'];
  readonly jobTitle: string;
  readonly coverNote: string;
  readonly terms: string;
  readonly presentation: Presentation;
  readonly options: readonly {
    readonly id: string;
    readonly label: string;
    readonly lines: readonly {
      readonly description: string;
      readonly qty: number;
      readonly unitPrice: Money;
      readonly dimensions: readonly { readonly widthTicks: number; readonly heightTicks: number }[];
    }[];
    /** Internal totals: only the customer-facing parts are copied. */
    readonly totals: OptionTotals;
  }[];
}

/** What the customer sees, frozen at send. Parsing with the strict schema refuses any cost key. */
export function buildSnapshot(x: SnapshotInput): QuoteSnapshot {
  return QuoteSnapshotSchema.parse({
    number: x.number,
    revNo: x.revNo,
    issuedAt: x.issuedAt.toISOString(),
    expiresAt: x.expiresAt.toISOString(),
    units: x.units,
    customer: x.customer,
    site: x.site,
    jobTitle: x.jobTitle,
    coverNote: x.coverNote,
    terms: x.terms,
    presentation: x.presentation,
    options: x.options.map((o) => ({
      id: o.id,
      label: o.label,
      lines: o.lines.map((l) => ({
        description: l.description,
        qty: l.qty,
        unitPrice: l.unitPrice.toJSON(),
        amount: l.unitPrice.mulFrac(BigInt(l.qty), 1n).toJSON(),
        dimensions: l.dimensions.map((d) => ({
          widthTicks: d.widthTicks,
          heightTicks: d.heightTicks,
        })),
      })),
      subtotal: o.totals.subtotal,
      taxes: o.totals.taxes.map((t) => ({
        code: t.code,
        name: t.name,
        rateBp: t.rateBp,
        amount: t.amount,
      })),
      total: o.totals.total,
    })),
  });
}
