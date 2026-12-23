import { hash, verify } from '@node-rs/argon2';

// argon2id is the library default (its Algorithm is a const enum we cannot import; the setup
// test asserts the $argon2id$ prefix). OWASP minimum: 19 MiB, 2 passes, 1 lane.
const PARAMS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string): Promise<string> => hash(password, PARAMS);

/** Hash of a random string: verifying against it costs the same as a real check. */
const DUMMY_HASH = hash(`dummy-${String(Math.random())}`, PARAMS);

/** Constant work whether or not the account exists, so timing does not reveal the email. */
export async function verifyPassword(
  stored: string | undefined,
  password: string,
): Promise<boolean> {
  const ok = await verify(stored ?? (await DUMMY_HASH), password);
  return stored !== undefined && ok;
}
