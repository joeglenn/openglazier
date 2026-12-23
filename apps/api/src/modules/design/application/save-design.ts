import type { DesignCreate, DesignModuleId, DesignUpdate } from '@openglazier/contracts';
import type { CatalogSnapshot, RuleSet } from '@openglazier/core/design-engine';
import { GENERIC_SHOWER_CATALOG } from '@openglazier/core/design-modules';
import type { UnitSystem } from '@openglazier/core/units';
import type { Logger } from 'pino';
import { CpuTimeoutError, type CpuPool } from '../../../shared/cpu/cpu-pool.js';
import { NotFoundError } from '../../../shared/errors.js';
import {
  DesignTimeoutError,
  staleDesign,
  type Design,
  type DesignRepo,
  type DesignSummary,
  type DesignWrite,
} from '../domain/design.js';

export interface DesignDeps {
  readonly repo: DesignRepo;
  readonly cpu: CpuPool;
  readonly log: Pick<Logger, 'warn'>;
  /** The rule set a new design snapshots. */
  readonly activeRules: () => RuleSet;
  readonly units: () => Promise<UnitSystem>;
}

/** A design as the api returns it; `clientHashMatches` only when the request sent `clientHash`. */
export type DesignView = Design & { readonly clientHashMatches?: boolean };

export interface DesignService {
  create(cmd: DesignCreate, actorId: string): Promise<DesignView>;
  update(id: string, cmd: DesignUpdate, actorId: string): Promise<DesignView>;
  /** Re-solves the stored input with the design's own rules; writes only if the result moved. */
  solve(id: string, clientHash: string | undefined, actorId: string): Promise<DesignView>;
  get(id: string): Promise<Design>;
  list(): Promise<readonly DesignSummary[]>;
  svg(id: string, panelId: string | undefined): Promise<string>;
  dxf(id: string): Promise<string>;
}

// shortcut: the SYNTHETIC generic shower hardware, as the browser uses; snapshot the catalog
// context's cutouts and hardware per design once the designers pick from it.
const CATALOG: CatalogSnapshot = GENERIC_SHOWER_CATALOG;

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
    try {
      const ctx = { rules, catalog: CATALOG, units: await deps.units() };
      const out = await cpu.run('design.solve', { moduleId, input, ctx });
      return { input, result: out.result, resultHash: out.hash, moduleVersion: out.moduleVersion };
    } catch (err) {
      if (err instanceof CpuTimeoutError) throw new DesignTimeoutError({ cause: err });
      throw err;
    }
  }

  /** The browser solves live, the server's answer is the one stored; a mismatch is a bug to find. */
  function withParity(d: Design, clientHash: string | undefined): DesignView {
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
    async create({ moduleId, input, clientHash }, actorId) {
      const rules = deps.activeRules();
      const solved = await solve(moduleId, input, rules);
      return withParity(await repo.create({ ...solved, moduleId, rules }, actorId), clientHash);
    },

    async update(id, { version, input, clientHash }, actorId) {
      const d = await load(id);
      if (d.version !== version) throw staleDesign(id); // early, to skip the solve; the repo re-checks
      const solved = await solve(d.moduleId, input, d.rules);
      return withParity(await repo.update(id, version, solved, actorId), clientHash);
    },

    async solve(id, clientHash, actorId) {
      const d = await load(id);
      const solved = await solve(d.moduleId, d.input, d.rules);
      const moved = solved.resultHash !== d.resultHash || solved.moduleVersion !== d.moduleVersion;
      return withParity(moved ? await repo.update(id, d.version, solved, actorId) : d, clientHash);
    },

    get: load,

    list: () => repo.list(),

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
