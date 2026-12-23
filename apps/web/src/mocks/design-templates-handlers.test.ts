import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import type { DesignCreate } from '@openglazier/contracts';
import { describe, expect, it } from 'vitest';
import { apiFetch } from '../api/client.js';
import { designApi } from '../features/design/api.js';
import { resetMockDb, seededOwner } from './db.js';

const rejected = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => e,
  );
const input = DESIGN_MODULES.shower.templates()[0]?.input as unknown as DesignCreate['input'];

describe('design templates mock (design.md v1.5) refuses what the api refuses', () => {
  it('a saved template lists only with templates=true; notes save and stay', async () => {
    resetMockDb(seededOwner());
    const design = await designApi.create({ moduleId: 'shower', name: 'Job', input });
    const tpl = await designApi.create({
      moduleId: 'shower',
      name: 'My usual',
      input,
      isTemplate: true,
      installNotes: 'Level the curb first',
    });
    expect([design.isTemplate, tpl.isTemplate, tpl.installNotes]).toEqual([
      false,
      true,
      'Level the curb first',
    ]);
    expect((await designApi.templates()).map((d) => d.id)).toEqual([tpl.id]);
    expect((await designApi.list()).map((d) => d.id)).toEqual([design.id]);
    const kept = await designApi.update(tpl.id, { version: tpl.version, input });
    expect(kept.installNotes).toBe('Level the curb first');
  });

  it('templates=yes → 400; notes over 4000 characters → 400', async () => {
    resetMockDb(seededOwner());
    expect(await rejected(apiFetch('/designs?templates=yes'))).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    const d = await designApi.create({ moduleId: 'shower', input });
    expect(
      await rejected(
        designApi.update(d.id, { version: d.version, input, installNotes: 'x'.repeat(4001) }),
      ),
    ).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
  });
});
