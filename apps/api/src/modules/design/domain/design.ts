import type { DesignModuleId } from '@openglazier/contracts';
import type { DesignResult, RuleSet } from '@openglazier/core/design-engine';
import type { PriceBook } from '@openglazier/pricing';
import { ConflictError, DomainError } from '../../../shared/errors.js';

/**
 * The price books a design is priced from, snapshotted at creation like the rules. `sample`: the
 * owner had no active book, so the SAMPLE book stands in.
 */
export interface CatalogueSnapshot {
  readonly source: 'price-books' | 'sample';
  readonly books: readonly PriceBook[];
}

/** The aggregate: the latest input and its authoritative (server) result. */
export interface Design {
  readonly id: string;
  /** Bumped on every write; a write must name the version it read (optimistic concurrency). */
  readonly version: number;
  readonly name: string;
  readonly moduleId: DesignModuleId;
  /** The module version that produced `result`. */
  readonly moduleVersion: number;
  /** Snapshot taken at creation, so a later change to the defaults never moves a saved design. */
  readonly rules: RuleSet;
  /** null: saved before designs pinned a catalogue; priced as `sample`. */
  readonly catalog: CatalogueSnapshot | null;
  readonly input: Readonly<Record<string, unknown>>;
  readonly result: DesignResult;
  readonly resultHash: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What a write stores; the version, timestamps and revision row are the repo's job. */
export type DesignWrite = Pick<Design, 'moduleVersion' | 'input' | 'result' | 'resultHash'> & {
  /** Omitted: the name stays. */
  readonly name?: string;
};

/** A list row: what the designs list shows, plus what it needs to price the design. */
export type DesignListRow = Pick<
  Design,
  | 'id'
  | 'version'
  | 'name'
  | 'moduleId'
  | 'moduleVersion'
  | 'resultHash'
  | 'updatedAt'
  | 'result'
  | 'catalog'
>;

export interface DesignRepo {
  find(id: string): Promise<Design | null>;
  list(): Promise<readonly DesignListRow[]>;
  create(
    d: DesignWrite & Pick<Design, 'moduleId' | 'rules' | 'catalog' | 'name'>,
    actorId: string,
  ): Promise<Design>;
  /** Throws a 409 when the stored version is no longer `expectedVersion`. */
  update(id: string, expectedVersion: number, d: DesignWrite, actorId: string): Promise<Design>;
}

export class DesignTimeoutError extends DomainError {
  constructor(options?: ErrorOptions) {
    super(
      'DESIGN_TIMEOUT',
      'The design took too long to solve. Simplify it and try again.',
      undefined,
      options,
    );
  }
}

export const staleDesign = (id: string): ConflictError =>
  new ConflictError('This design was changed on another device. Reload it to see the latest.', {
    entity: 'Design',
    id,
  });
