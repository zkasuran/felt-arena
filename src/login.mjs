// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { randomBytes } from 'node:crypto';
import { publicKey, verifyText } from './identity.mjs';
import { FLOP_GENESIS } from './flop.mjs';
import { RoomError } from './public-circuit.mjs';
import { transaction } from './circuit-storage.mjs';
import {
  credential,
  cookie,
  getSession,
  lifetime,
  sameOrigin,
  sessionInfo,
  tokenHash,
} from './web-session.mjs';

const challengeMs = 5 * 60_000;
const random = () => randomBytes(32).toString('hex');
async function accountFor(method, account, chainId) {
  if (typeof account !== 'string' || account.length > 128)
    throw new RoomError(400, 'Invalid public account.');
  if (method === 'did' && publicKey(account)) return { method, account, did: account };
  if (method === 'flop' && /^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(account)) {
    const { decodeAddress, encodeAddress } = await import('@polkadot/util-crypto');
    try {
      const raw = decodeAddress(account);
      if (raw.length !== 32) throw Error();
      const address = encodeAddress(raw, 42);
      return { method, account: address, did: `did:pkh:polkadot:${FLOP_GENESIS.slice(2, 34)}:${address}` };
    } catch {
      /* Return one public validation error. */
    }
  }
  if (
    method === 'ethereum' &&
    /^0x[\da-f]{40}$/i.test(account) &&
    Number.isSafeInteger(chainId) &&
    chainId > 0
  ) {
    const { getAddress } = await import('ethers');
    try {
      const address = getAddress(account);
      return { method, account: address, chainId, did: `did:pkh:eip155:${chainId}:${address}` };
    } catch {
      /* Invalid EIP-55 checksum. */
    }
  }
  throw new RoomError(400, 'Enter an Ed25519 did:key or a supported wallet account.');
}
function messageFor(c) {
  const label = { did: 'Ed25519 DID', flop: 'FLOP wallet', ethereum: 'Ethereum account' }[c.method];
  const host = new URL(c.origin).host;
  const lines = [
    `${host} wants you to sign in with your ${label}:`,
    c.account,
    '',
    'Authorize this browser to play poker for 8 hours. No transactions or spending permission.',
    '',
    `URI: ${c.origin}/`,
    'Version: 1',
  ];
  if (c.method === 'ethereum') lines.push(`Chain ID: ${c.chainId}`);
  if (c.method === 'flop') lines.push(`Network: FLOP Testnet ${FLOP_GENESIS}`);
  lines.push(
    `Nonce: ${c.id}`,
    `Issued At: ${new Date(c.created).toISOString()}`,
    `Expiration Time: ${new Date(c.expires).toISOString()}`,
    'Resources:',
    `- ${c.delegate}`,
  );
  return lines.join('\n');
}
async function validProof(c, signature) {
  if (typeof signature !== 'string' || signature.length > 160) return false;
  const message = messageFor(c);
  if (c.method === 'did') return verifyText(publicKey(c.account), message, signature);
  if (c.method === 'flop') {
    if (!/^0x[\da-f]{128}(?:[\da-f]{2})?$/i.test(signature)) return false;
    const { cryptoWaitReady, signatureVerify } = await import('@polkadot/util-crypto');
    await cryptoWaitReady();
    try {
      const result = signatureVerify(message, signature, c.account);
      return result.isValid && ['sr25519', 'ed25519'].includes(result.crypto);
    } catch {
      return false;
    }
  }
  if (!/^0x[\da-f]{130}$/i.test(signature)) return false;
  const { verifyMessage } = await import('ethers');
  try {
    return verifyMessage(message, signature) === c.account;
  } catch {
    return false;
  }
}

export async function loginRequest({ storage, headers, origin, method, body, clock = Date.now }) {
  const now = clock();
  if (method === 'GET')
    return { value: { session: sessionInfo(await getSession(storage, headers, origin, now)) } };
  if (method !== 'POST') throw new RoomError(405, 'Use GET or POST.');
  sameOrigin(headers, origin);
  if (!body || !['challenge', 'finish', 'logout'].includes(body.op))
    throw new RoomError(400, 'Unknown sign-in operation.');
  const intent = credential(headers, origin, 'challenge');
  const current = credential(headers, origin, 'session');
  if (body.op === 'logout' && !current && !intent) return { value: { session: null } };
  const account = body.op === 'challenge' ? await accountFor(body.method, body.account, body.chainId) : null;
  if (account && !publicKey(body.delegate)) throw new RoomError(400, 'Invalid browser session key.');
  return transaction(storage, async (state) => {
    state.challenges = state.challenges.filter((c) => c.expires > clock());
    state.sessions = state.sessions.filter((s) => s.expires > clock());
    if (body.op === 'challenge') {
      state.challenges = state.challenges.filter((c) => c.intent !== intent);
      if (state.challenges.length >= 512)
        throw new RoomError(429, 'Sign-in is busy. Try again in five minutes.');
      const binding = random();
      const c = {
        ...account,
        id: random(),
        intent: tokenHash(binding),
        delegate: body.delegate,
        origin,
        created: now,
        expires: now + challengeMs,
      };
      state.challenges.push(c);
      return {
        changed: true,
        value: {
          value: { id: c.id, message: messageFor(c), account: c.account, expires: c.expires },
          cookies: [cookie(origin, 'challenge', binding, challengeMs / 1000)],
        },
      };
    }
    const cookies = [cookie(origin, 'challenge', '', 0), cookie(origin, 'session', '', 0)];
    if (body.op === 'logout') {
      state.sessions = state.sessions.filter((s) => s.token !== current);
      state.challenges = state.challenges.filter((c) => c.intent !== intent);
      return { changed: true, value: { value: { session: null }, cookies } };
    }
    const c = state.challenges.find(
      (entry) => entry.id === body.id && entry.intent === intent && entry.origin === origin,
    );
    if (!c || !(await validProof(c, body.signature)) || c.expires <= clock())
      throw new RoomError(401, 'The proof did not verify or the sign-in request expired.');
    state.challenges = state.challenges.filter((entry) => entry.id !== c.id);
    state.sessions = state.sessions.filter((entry) => entry.token !== current);
    if (state.sessions.length >= 4096) throw new RoomError(503, 'Session capacity reached.');
    const raw = random();
    const session = {
      did: c.did,
      method: c.method,
      account: c.account,
      delegate: c.delegate,
      origin,
      token: tokenHash(raw),
      expires: clock() + lifetime,
    };
    state.sessions.push(session);
    return {
      changed: true,
      value: {
        value: { session: sessionInfo(session) },
        cookies: [cookies[0], cookie(origin, 'session', raw, lifetime / 1000)],
      },
    };
  });
}
