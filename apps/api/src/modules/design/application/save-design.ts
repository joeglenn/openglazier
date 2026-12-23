import type {
  DesignCreate,
  DesignModuleId,
  DesignUpdate,
  PriceSummary,
} from '@openglazier/contracts';
import type { CatalogSnapshot, RuleSet } from '@openglazier/core/design-engine';
import { DESIGN_MODULES, GENERIC_SHOWER_CATALOG } from '@openglazier/core/design-modules';
import type { MoneyJSON, UnitSystem } from '@openglazier/core/units';
import { priceSummary, snapshotOf, type PriceBook, type PriceOptions } from '@openglazier/pricing';
import type { Logger } from 'pino';
import { CpuTimeoutError, type CpuPool } from '../../../shared/cpu/cpu-pool.js';
import { fieldError, NotFoundError } from '../../../shared/errors.js';
import {
  DesignTimeoutError,
  staleDesign,
  type Design,
  type DesignListRow,
  type DesignRepo,
  type DesignWrite,
} from '../domain/design.js';

export interface DesignDeps {
  readonly repo: DesignRepo;
  readonly cpu: CpuPool;
  readonly log: Pick<Logger, 'warn'>;
  /** The rule set a new design snapshots. */
  readonly activeRules: () => RuleSet;
  /** Every supplier's active price book; a new design snapshots them. */
  readonly activeBooks: () => Promise<readonly PriceBook[]>;
  /** The owner's quoting settings (sales). */
  readonly priceOptions: () => Promise<PriceOptions>;
  readonly units: () => Promise<UnitSystem>;
}

/**
 * A design as the api returns it: priced, without its catalogue snapshot; `clientHashMatches` only
 * when the request sent `clientHash`.
 */
export type DesignView = Omit<Design, 'catalog'> & {
  readonly price: PriceSummary;
  readonly clientHashMatches?: boolean;
};

export interface DesignService {
  create(cmd: DesignCreate, actorId: string): Promise<DesignView>;
  update(id: string, cmd: DesignUpdate, actorId: string): Promise<DesignView>;
  /** Re-solves the stored input with the design's own rules; writes only if the result moved. */
  solve(id: string, clientHash: string | undefined, actorId: string): Promise<DesignView>;
  get(id: string): Promise<DesignView>;
  list(): Promise<readonly (Omit<DesignListRow, 'result' | 'catalog'> & { sell: MoneyJSON })[]>;
  svg(id: string, panelId: string | undefined): Promise<string>;
  dxf(id: string): Promise<string>;
}

// shortcut: the solve uses the SYNTHETIC generic shower hardware, as the browser does, because the
// shower module picks SKUs by GENERIC_STYLE; snapshot the catalogue's hardware and cutouts per design
// (beside its price books) once styles come from the catalogue.
const CATALOG: CatalogSnapshot = GENERIC_SHOWER_CATALOG;

const registered = (id: DesignModuleId): id is keyof typeof DESIGN_MODULES => id in DESIGN_MODULES;

export function createDesignService(deps: DesignDeps): DesignService {
  const { repo, cpu, log } = deps;

  async function load(id: string): Promise<Design> {
    const d = await repo.find(id);
    if (d === null) throw new NotFoundError('Design', id);
    return d;
  }

  async function solve(
    moduleId: DesignModuleId,
    input: Design['input'],
    rules: RuleSet,
  ): Promise<DesignWrite> {
    // shortcut: the contract names designers before core registers them (entrance, Phase 6 Task 19).
    if (!registered(moduleId))
      throw fieldError('moduleId', `The ${moduleId} designer is not available yet`);
    try {
      const ctx = { rules, catalog: CATALOG, units: await deps.units() };
      const out = await cpu.run('design.solve', { moduleId, input, ctx });
      return { input, result: out.result, resultHash: out.hash, moduleVersion: out.moduleVersion };
    } catch (err) {
      if (err instanceof CpuTimeoutError) throw new DesignTimeoutError({ cause: err });
      throw err;
    }
  }

  async function view({ catalog, ...d }: Design): Promise<DesignView> {
    return { ...d, price: priceSummary(d.result, catalog, await deps.priceOptions()) };
  }

  /** The browser solves live, the server's answer is the one stored; a mismatch is a bug to find. */
  async function withParity(design: Design, clientHash: string | undefined): Promise<DesignView> {
    const d = await view(design);
    if (clientHash === undefined) return d;
    const clientHashMatches = clientHash === d.resultHash;
    if (!clientHashMatches) {
      log.warn(
        {
          designId: d.id,
          moduleId: d.moduleId,
          moduleVersion: d.moduleVersion,
          clientHash,
          serverHash: d.resultHash,
        },
        'design result hash mismatch: the server result wins',
      );
    }
    return { ...d, clientHashMatches };
  }

  return {
    async create({ moduleId, name = 'Untitled design', input, clientHash }, actorId) {
      const rules = deps.activeRules();
      const catalog = snapshotOf(await deps.activeBooks());
      const solved = await solve(moduleId, input, rules);
      return withParity(
        await repo.create({ ...solved, moduleId, name, rules, catalog }, actorId),
        clientHash,
      );
    },

    async update(id, { version, name, input, clientHash }, actorId) {
      const d = await load(id);
      if (d.version !== version) throw staleDesign(id); // early, to skip the solve; the repo re-checks
      const solved = await solve(d.moduleId, input, d.rules);
      const write = name === undefined ? solved : { ...solved, name };
      return withParity(await repo.update(id, version, write, actorId), clientHash);
    },

    async solve(id, clientHash, actorId) {
      const d = await load(id);
      const solved = await solve(d.moduleId, d.input, d.rules);
      const moved = solved.resultHash !== d.resultHash || solved.moduleVersion !== d.moduleVersion;
      return withParity(moved ? await repo.update(id, d.version, solved, actorId) : d, clientHash);
    },

    get: async (id) => view(await load(id)),

    async list() {
      const opts = await deps.priceOptions();
      return (await repo.list()).map(({ result, catalog, ...row }) => ({
        ...row,
        sell: priceSummary(result, catalog, opts).sell,
      }));
    },

    async svg(id, panelId) {
      const { panels } = (await load(id)).result;
      const panel = panelId === undefined ? panels[0] : panels.find((p) => p.id === panelId);
      if (panel === undefined) throw new NotFoundError('Panel', panelId ?? `of design ${id}`);
      const opts = { units: await deps.units(), showCutouts: true, cutouts: CATALOG.cutouts };
      return cpu.run('svg.draw', { panel, opts });
    },

    async dxf(id) {
      const { panels } = (await load(id)).result;
      return cpu.run('dxf.write', {
        panels,
        opts: { includeCutouts: true, cutouts: CATALOG.cutouts },
      });
    },
  };
}
