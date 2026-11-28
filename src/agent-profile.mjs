// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createHash } from 'node:crypto';
import { validateStrategy } from '../public/strategy.mjs';
import { blobStorage, transaction } from './circuit-storage.mjs';
import { RoomError } from './public-circuit.mjs';

export const emptyProfiles = () => ({ profiles: {}, used: [] });
export const cloudProfileStorage = blobStorage('agents/v1/profiles.json', emptyProfiles);

const maxOwners = 1024;
const maxRecentSaves = 1500;
const maxRecentSavesPerOwner = 32;

// The circuit authenticates the owner before dispatch. Neither operation takes an owner in data.
export function agentProfileRequest(storage, { command, did, data, nonce, time }, now) {
  if (!storage) throw new RoomError(503, 'Agent profile storage is unavailable.');
  if (command === 'agent-get') {
    if (Object.keys(data).length) throw new RoomError(400, 'Agent profile reads take no parameters.');
    return transaction(storage, (state) => ({ changed: false, value: { profile: state.profiles[did] ?? null } }));
  }

  if (Object.keys(data).length !== 2 || !Object.hasOwn(data, 'revision') || !Object.hasOwn(data, 'strategy'))
    throw new RoomError(400, 'A profile save requires just a revision and a strategy.');
  const { revision } = data;
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER)
    throw new RoomError(400, 'Invalid agent profile revision.');
  let strategy;
  try {
    strategy = validateStrategy(data.strategy);
  } catch {
    throw new RoomError(400, 'Invalid agent strategy.');
  }
  const fingerprint = createHash('sha256').update(JSON.stringify({ revision, strategy })).digest('base64url');
  const profile = { revision: revision + 1, strategy };

  return transaction(storage, (state) => {
    const recent = state.used.filter((entry) => entry.expires > now);
    const ownerSaves = recent.filter((entry) => entry.did === did);
    const prior = ownerSaves.find((entry) => entry.nonce === nonce);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new RoomError(409, 'Nonce already used for a different save.');
      // The matching payload reconstructs the original response even if a later save has landed.
      return { changed: false, value: { profile } };
    }

    const current = state.profiles[did];
    if ((current?.revision ?? 0) !== revision)
      throw new RoomError(409, 'Agent profile changed. Reload before saving.');
    if (!current && Object.keys(state.profiles).length >= maxOwners)
      throw new RoomError(503, 'Agent profile capacity reached.');
    if (ownerSaves.length >= maxRecentSavesPerOwner || recent.length >= maxRecentSaves)
      throw new RoomError(429, 'Too many recent agent saves. Try again shortly.');

    state.profiles[did] = profile;
    // Keep each receipt for at least a minute from acceptance and through its signature's lifetime.
    recent.push({ did, nonce, fingerprint, expires: Math.max(now, time) + 60_001 });
    state.used = recent;
    return { changed: true, value: { profile } };
  });
}
