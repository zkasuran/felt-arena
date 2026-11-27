// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createHash } from 'node:crypto';
import { blobStorage } from './circuit-storage.mjs';
import { RoomError } from './public-circuit.mjs';

export const emptyAccounts = () => ({ challenges: [], sessions: [] });
export const accountStorage = blobStorage('accounts/v1/sessions.json', emptyAccounts);
export const tokenHash = (raw) => createHash('sha256').update(raw).digest('hex');
export const lifetime = 8 * 60 * 60 * 1000;

function cookieName(origin, kind) {
  return `${origin.startsWith('https://') ? '__Host-' : ''}felt-${kind}`;
}
export function credential(headers, origin, kind) {
  const name = cookieName(origin, kind) + '=';
  const value = (headers.cookie ?? '')
    .split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(name))
    ?.slice(name.length);
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? tokenHash(value) : null;
}
export function cookie(origin, kind, value, seconds) {
  return `${cookieName(origin, kind)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${origin.startsWith('https://') ? '; Secure' : ''}`;
}
export function sessionInfo(session) {
  if (!session) return null;
  const { did, delegate, method, account, expires } = session;
  return { did, delegate, method, account, expires };
}
export async function getSession(storage, headers, origin, now) {
  const token = credential(headers, origin, 'session');
  if (!token) return null;
  const { state } = await storage.read();
  return (
    state.sessions.find((entry) => entry.token === token && entry.origin === origin && entry.expires > now) ??
    null
  );
}
export function sameOrigin(headers, origin) {
  if (headers.origin !== origin) throw new RoomError(403, 'Sign in from the same arena origin.');
}
export async function sessionForRequest(body, storage, headers, origin, now) {
  if (body?.login !== true) return null;
  sameOrigin(headers, origin);
  const session = await getSession(storage, headers, origin, now);
  if (!session || session.did !== body.did) throw new RoomError(401, 'Sign in again to use this account.');
  return session;
}
