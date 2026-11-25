import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Password hashes are stored as `scrypt:N:r:p:salt:hash` (salt and hash are base64url). Colons, not dollar
 * signs, so .env files never try to expand the value.
 * Generate one with `npm run portal:add-user`. Plain passwords are never stored anywhere.
 */
const KEY_LENGTH = 64;
const DEFAULT_N = 16384;
const DEFAULT_R = 8;
const DEFAULT_P = 1;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEY_LENGTH, { N: DEFAULT_N, r: DEFAULT_R, p: DEFAULT_P });
  return ["scrypt", DEFAULT_N, DEFAULT_R, DEFAULT_P, salt.toString("base64url"), hash.toString("base64url")].join(":");
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltText, hashText] = parts;
  const N = Number(n);
  const R = Number(r);
  const P = Number(p);
  if (![N, R, P].every(Number.isInteger) || N < 16384 || N > 1 << 20 || R < 1 || R > 32 || P < 1 || P > 4) return false;
  const expected = Buffer.from(hashText, "base64url");
  if (expected.length < 32) return false;
  const actual = scryptSync(password, Buffer.from(saltText, "base64url"), expected.length, {
    N,
    r: R,
    p: P,
    maxmem: 256 * N * R + 1024 * 1024,
  });
  return timingSafeEqual(actual, expected);
}

/** A fixed hash used to spend the same time on unknown emails, so timing does not reveal who has an account. */
export const DUMMY_HASH = hashPassword(randomBytes(16).toString("hex"));
