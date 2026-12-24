// Task 10: the size budget and memory on the 8 GB droplet (the numbers are printed for the plan's Deviations).
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanup, exec, IMAGE, owner, run, volume } from './harness.js';

afterAll(cleanup);
const MiB = 1024 * 1024;

describe('resources', () => {
  it('size ≤ 900 MB (du -sxm / in a container); prints the number (RF 13)', async () => {
    const r = await exec('sh', [
      fileURLToPath(new URL('../../../infra/image/size.sh', import.meta.url)),
      IMAGE,
      '900',
    ]);
    console.log(r.out);
    expect(r.code, r.out + r.err).toBe(0);
  });

  it('--memory 3g: 30 PDF renders + 30 design solves keep memory.peak < 2.5 GiB; idle memory.current < 1 GiB after 60 s; app oom_score_adj 500 (RF 12)', async () => {
    const i = await run({ volume: await volume(), memory: '3g' });
    expect(i.exitCode, await i.logs()).toBeNull();
    const o = await owner(i);
    expect((await i.exec('openglazier', 'seed-sample')).code).toBe(0);
    const [t] = DESIGN_MODULES.shower.templates();
    if (!t) throw new Error('no shower template');
    const ids: string[] = [];
    for (let n = 0; n < 30; n++) {
      const r = await o.session.api('POST', '/api/designs', {
        moduleId: 'shower',
        name: `SYNTHETIC burst ${String(n)}`,
        input: t.input,
      });
      expect(r.status).toBe(201);
      ids.push(((await r.json()) as { id: string }).id);
    }
    const started = Date.now();
    const burst = await Promise.all([
      ...ids.map((id) => o.session.api('POST', `/api/designs/${id}/solve`, {})),
      ...ids.map((id) => o.session.api('GET', `/api/designs/${id}/install-sheet.pdf`)),
    ]);
    const elapsed = Date.now() - started;
    const bodies = await Promise.all(
      burst.map(
        async (r) =>
          [r.status, r.headers.get('content-type'), (await r.arrayBuffer()).byteLength] as const,
      ),
    );
    expect(bodies.filter(([s]) => s !== 200)).toEqual([]);
    expect(
      bodies.slice(30).every(([, type, bytes]) => type === 'application/pdf' && bytes > 1000),
    ).toBe(true);
    const peak = Number((await i.exec('cat', '/sys/fs/cgroup/memory.peak')).out);
    await sleep(60_000);
    const idle = Number((await i.exec('cat', '/sys/fs/cgroup/memory.current')).out);
    const oom = await i.exec(
      'sh',
      '-c',
      'for d in /proc/[0-9]*; do tr "\\0" " " <"$d/cmdline" | grep -q "node dist/[m]ain.js" && cat "$d/oom_score_adj"; done',
    );
    console.log(
      `memory: peak ${String(Math.round(peak / MiB))} MiB after the burst (${String(elapsed)} ms), idle ${String(Math.round(idle / MiB))} MiB 60 s later`,
    );
    expect(peak).toBeLessThan(2.5 * 1024 * MiB);
    expect(idle).toBeLessThan(1024 * MiB);
    expect(oom.out.split('\n')).toEqual(['500']);
  });
});
