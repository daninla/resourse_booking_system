import argon2 from 'argon2';

/** argon2id with the library defaults (m=64 MiB, t=3, p=4): OWASP-recommended. */
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false; // malformed hash
  }
}

/**
 * A real hash of a random password, computed once. Logging in with an unknown e-mail still
 * runs a full argon2 verify against it, so response time does not reveal which e-mails exist.
 */
let dummyHash: Promise<string> | undefined;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(`dummy-${Math.random()}`);
  return dummyHash;
}
