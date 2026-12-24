/**
 * Drives the built image from Node (`OG_IMAGE=<tag> pnpm --filter @openglazier/api test:image`). Everything a test
 * file makes is named `og-it-<pid>-…` (images `og-it-<pid>:<name>`) and removed by `cleanup()` in its afterAll.
 */
import { execFile } from 'node:child_process';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Secret, TOTP } from 'otpauth';

function required(): string {
  const v = process.env['OG_IMAGE'];
  if (v === undefined || v === '') throw new Error('build the image and set OG_IMAGE');
  return v;
}
export const IMAGE = required();
export const PREFIX = `og-it-${String(process.pid)}-`;
/** Derived images are tagged `<REPO>:<name>`, so og-host.sh can run them as OG_REPO + tag. */
export const REPO = `og-it-${String(process.pid)}`;
const FIXTURES = fileURLToPath(new URL('fixtures/', import.meta.url));
let n = 0;
export const uid = (what: string): string => `${PREFIX}${what}-${String(++n)}`;

export interface Run {
  code: number;
  out: string;
  err: string;
}
export function exec(cmd: string, args: readonly string[], env?: NodeJS.ProcessEnv): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { maxBuffer: 256 << 20, env: { ...process.env, ...env } },
      (e, out, err) => {
        const code = e === null ? 0 : typeof e.code === 'number' ? e.code : 1;
        resolve({ code, out: out.trim(), err });
      },
    );
  });
}
export const docker = (...args: string[]): Promise<Run> => exec('docker', args);
/** docker, throwing with stderr on a non-zero exit. */
export async function must(...args: string[]): Promise<string> {
  const r = await docker(...args);
  if (r.code !== 0) throw new Error(`docker ${args.join(' ')} → ${String(r.code)}: ${r.err}`);
  return r.out;
}

export async function volume(): Promise<string> {
  return must('volume', 'create', uid('vol'));
}
/** A root shell in a throwaway container on a stopped volume (the image has everything needed). */
export const onVolume = (vol: string, script: string): Promise<Run> =>
  docker('run', '--rm', '-v', `${vol}:/data`, '--entrypoint', 'sh', IMAGE, '-c', script);

export interface Instance {
  readonly name: string;
  readonly base: string;
  readonly https?: string;
  /** null while it runs; the exit status once it stopped by itself (a refusal). */
  readonly exitCode: number | null;
  exec(...cmd: string[]): Promise<Run>;
  logs(): Promise<string>;
  stop(): Promise<void>;
  remove(): Promise<void>;
}

async function port(name: string, p: number): Promise<string> {
  return (await must('port', name, `${String(p)}/tcp`)).split('\n')[0] ?? '';
}

/** An Instance for a container already running (e.g. one og-host.sh started). */
export async function attach(name: string, exitCode: number | null = null): Promise<Instance> {
  const running = exitCode === null;
  const base = running ? `http://${await port(name, 80)}` : '';
  const https = running && (await docker('port', name, '443/tcp')).code === 0;
  return {
    name,
    base,
    ...(https ? { https: `https://${await port(name, 443)}` } : {}),
    exitCode,
    exec: (...cmd) => docker('exec', name, ...cmd),
    logs: async () => {
      const r = await docker('logs', name);
      return r.out + r.err;
    },
    stop: async () => {
      await docker('stop', '-t', '35', name);
    },
    remove: async () => {
      await docker('rm', '-f', '-v', name);
    },
  };
}

/** Waits until healthy (or until it stopped by itself, for refusal tests); 5 minutes at most. */
export async function waitFor(name: string): Promise<number | null> {
  for (let i = 0; i < 300; i++) {
    const s = await must(
      'inspect',
      '-f',
      '{{.State.Status}} {{.State.ExitCode}} {{.State.Health.Status}}',
      name,
    );
    const [status, code, health] = s.split(' ');
    if (status === 'exited') return Number(code);
    if (health === 'healthy') return null;
    await sleep(1000);
  }
  throw new Error(
    `${name} neither became healthy nor stopped in 5 minutes:\n${(await docker('logs', name)).err}`,
  );
}

export async function run(o: {
  volume: string;
  image?: string;
  env?: Record<string, string>;
  https?: boolean;
  memory?: string;
  networks?: string[];
  /** Extra `docker run` arguments, e.g. a restic repository volume. */
  args?: string[];
}): Promise<Instance> {
  const name = uid('c');
  const args = ['run', '-d', '--name', name, '--health-interval', '2s', '-v', `${o.volume}:/data`];
  args.push('-p', '127.0.0.1::80');
  if (o.https === true) args.push('-p', '127.0.0.1::443', '-e', 'OG_TLS_ISSUER=internal');
  if (o.memory !== undefined) args.push('--memory', o.memory);
  for (const [k, v] of Object.entries(o.env ?? {})) args.push('-e', `${k}=${v}`);
  const [first, ...more] = o.networks ?? [];
  if (first !== undefined) args.push('--network', first);
  args.push(...(o.args ?? []), o.image ?? IMAGE);
  await must(...args);
  for (const net of more) await must('network', 'connect', net, name);
  return attach(name, await waitFor(name));
}

/** FROM IMAGE plus the named fixtures/<m> migrations; OG_VERSION=it-<name> names its pre-migration dumps. */
export async function derivedImage(name: string, migrations: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `${PREFIX}img-`));
  try {
    for (const m of migrations) await cp(join(FIXTURES, m), join(dir, m), { recursive: true });
    const copies = migrations.map((m) => `COPY ${m} /app/prisma/migrations/${m}\n`).join('');
    await writeFile(join(dir, 'Dockerfile'), `FROM ${IMAGE}\n${copies}ENV OG_VERSION=it-${name}\n`);
    const tag = `${REPO}:${name}`;
    await must('build', '-q', '-t', tag, dir);
    return tag;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Removes every container, volume, network and image this process made. */
export async function cleanup(): Promise<void> {
  const ids = async (...a: string[]) => (await docker(...a)).out.split('\n').filter(Boolean);
  const containers = await ids('ps', '-aq', '--filter', `name=${PREFIX}`);
  if (containers.length > 0) await docker('rm', '-f', '-v', ...containers);
  const volumes = await ids('volume', 'ls', '-q', '--filter', `name=${PREFIX}`);
  if (volumes.length > 0) await docker('volume', 'rm', '-f', ...volumes);
  const networks = await ids('network', 'ls', '-q', '--filter', `name=${PREFIX}`);
  if (networks.length > 0) await docker('network', 'rm', ...networks);
  const images = await ids('images', '--format', '{{.Repository}}:{{.Tag}}', REPO);
  if (images.length > 0) await docker('rmi', '-f', ...images);
}

/** A cookie-jar HTTP client with the CSRF header (docs/contracts/auth-setup.md). */
export interface Session {
  api(method: string, path: string, body?: unknown): Promise<Response>;
}
function session(base: string): Session {
  const jar = new Map<string, string>();
  return {
    async api(method, path, body) {
      const headers: Record<string, string> = {};
      const form = body instanceof FormData;
      if (body !== undefined && !form) headers['content-type'] = 'application/json';
      if (jar.size > 0) headers['cookie'] = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
      const csrf = jar.get('og_csrf');
      if (csrf !== undefined && method !== 'GET') headers['x-csrf-token'] = csrf;
      const res = await fetch(base + path, {
        method,
        headers,
        redirect: 'manual',
        ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair = ''] = c.split(';');
        const eq = pair.indexOf('=');
        jar.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      return res;
    },
  };
}

export interface Owner {
  readonly email: string;
  readonly password: string;
  readonly totpSecret: string | null;
  /** The setup session. */
  readonly session: Session;
  /** Password (+ a fresh TOTP code) login on `on` (default: the instance set up); throws unless 200. */
  login(on?: Instance): Promise<Session & { res: Response }>;
}

/** Finishes setup through the API with `openglazier setup-token`, optionally enrolling TOTP. */
export async function owner(i: Instance, o: { totp?: boolean } = {}): Promise<Owner> {
  const token = (await i.exec('openglazier', 'setup-token')).out;
  const email = 'owner@example.com';
  const password = `it-${String(Date.now())}-password`;
  const s = session(i.base);
  const setup = await s.api('POST', '/api/setup', {
    setupToken: token,
    owner: { email, password },
    company: { name: 'SYNTHETIC Glass Ltd' },
    currency: 'CAD',
  });
  if (setup.status !== 201)
    throw new Error(`setup → ${String(setup.status)} ${await setup.text()}`);
  let totp: TOTP | null = null;
  let lastStep = -1;
  // A code is accepted once: wait for a step nobody used yet.
  const code = async (t: TOTP) => {
    while (Math.floor(Date.now() / 30_000) <= lastStep) await sleep(1000);
    lastStep = Math.floor(Date.now() / 30_000);
    return t.generate();
  };
  if (o.totp === true) {
    const { secret } = (await (await s.api('POST', '/api/auth/totp/enroll')).json()) as {
      secret: string;
    };
    totp = new TOTP({ secret: Secret.fromBase32(secret) });
    const confirm = await s.api('POST', '/api/auth/totp/confirm', { code: await code(totp) });
    if (confirm.status !== 204) throw new Error(`totp confirm → ${String(confirm.status)}`);
  }
  return {
    email,
    password,
    totpSecret: totp === null ? null : totp.secret.base32,
    session: s,
    async login(on = i) {
      const l = session(on.base);
      const res = await l.api('POST', '/api/auth/login', {
        email,
        password,
        ...(totp === null ? {} : { totp: await code(totp) }),
      });
      if (res.status !== 200) throw new Error(`login → ${String(res.status)} ${await res.text()}`);
      return { ...l, res };
    },
  };
}

/** `psql -At -c <sql>` as postgres inside the instance. */
export async function sql(i: Instance, q: string): Promise<string> {
  const r = await i.exec(
    's6-setuidgid',
    'postgres',
    'psql',
    '-XAt',
    '-h',
    '/run/postgresql',
    '-d',
    'openglazier',
    '-c',
    q,
  );
  if (r.code !== 0) throw new Error(`psql: ${r.err}`);
  return r.out;
}
