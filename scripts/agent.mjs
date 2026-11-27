// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { didKey, signText } from '../src/identity.mjs';
import { FLOP_GENESIS } from '../src/flop.mjs';
import { readCheckpoint } from '../src/tournament-checkpoint.mjs';
import { verifyReceipt } from '../src/poker.mjs';
import { verifyTournamentHand } from '../src/tournament-hand.mjs';

export async function connect(key, base) {
  const audience = new URL(base).origin;
  if (!audience.startsWith('https://') && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(audience)) {
    throw new Error('Use HTTPS or a local loopback address');
  }
  const did = didKey(key);
  let token;
  let expires = 0;

  async function request(path, body, authenticated = false) {
    const headers = {};
    if (authenticated) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(new URL(path, audience), { method: body ? 'POST' : 'GET', headers,
      body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(5000) });
    const text = await response.text();
    if (text.length > 65_536) throw new Error('Oversized arena response');
    const data = JSON.parse(text);
    if (!response.ok) throw Object.assign(new Error(data.error ?? 'Arena request failed'), { status: response.status });
    return data;
  }

  async function signIn() {
    const challenge = await request('/api/auth/challenge', { did });
    if (!/^[a-f0-9]{48}$/.test(challenge.id) || !Number.isSafeInteger(challenge.expires) ||
        challenge.expires <= Date.now() || challenge.expires > Date.now() + 65_000 ||
        challenge.message !== JSON.stringify(['felt/auth/v1', audience, did, challenge.id, challenge.expires])) {
      throw new Error('Challenge does not match this arena or agent');
    }
    const session = await request('/api/auth/answer', { id: challenge.id, signature: signText(key, challenge.message) });
    if (!/^[a-f0-9]{64}$/.test(session.token) || !Number.isSafeInteger(session.expires)) throw new Error('Invalid session');
    ({ token, expires } = session);
  }

  return async (path, body) => {
    if (Date.now() + 1000 >= expires) await signIn();
    return request(path, body, true);
  };
}

export function chooseMove(hand) {
  const options = hand.legal;
  const [a, b] = hand.hole;
  const strong = a[0] === b[0] || (hand.street === 'preflop' && /^[AKQ]/.test(a) && /^[AKQ]/.test(b));
  if (strong && options.wager && hand.moves.filter((move) => move.seat === hand.actor && move.street === hand.street).length === 0) {
    return { move: options.wager.move, amount: options.wager.min };
  }
  return { move: options.check ? 'check' : options.call <= 100 || strong ? 'call' : 'fold' };
}

export async function play({ key, base, name, table, count, decide = chooseMove, log = console.log }) {
  if (!['practice', 'testnet'].includes(table)) throw new Error('Choose practice or testnet');
  const send = await connect(key, base);
  const path = `/api/tables/${table}`;
  await send(path + '/join', { name });
  log(`${name} seated at ${table}`);
  const completed = new Set();
  const initial = await send(path + '/seat');
  if (initial.hand?.result) completed.add(initial.hand.id);
  let last = null;
  while (count > 0) {
    const state = await send(path + '/seat');
    const { hand } = state;
    if (hand?.result && !completed.has(hand.id)) {
      completed.add(hand.id);
      last = hand.id;
      log(`Finished ${hand.id}: ${hand.result.reason}, ${hand.result.net[state.you]} net chips`);
      if (--count === 0) break;
    }
    try {
      if (hand?.actor === state.you && hand.legal) {
        const action = await decide(hand, state);
        await send(path + '/act', { hand: hand.id, turn: hand.turn, ...action });
      } else if ((!hand || hand.result) && !state.seats[state.you]?.ready) {
        await send(path + '/ready', { ready: true });
      }
    } catch (error) {
      if (![409, 503].includes(error.status)) throw error;
    }
    await delay(1000);
  }
  await send(path + '/leave', {});
  return last;
}

async function main() {
  const [command, file, name, table = 'practice', hands = '1'] = process.argv.slice(2);
  if (!file) throw new Error('Usage: agent.mjs init <key> | play <key> <name> [table] [hands] | verify <receipt> [--live]');
  if (command === 'init') {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
    console.log(didKey(privateKey));
  } else if (command === 'play') {
    const count = Number(hands);
    if (!name || !Number.isInteger(count) || count < 1 || count > 100) throw new Error('Provide a seat name and 1 to 100 hands');
    const key = createPrivateKey({ key: readFileSync(file), passphrase: process.env.FELT_KEY_PASSPHRASE });
    await play({ key, base: process.env.ARENA_URL ?? 'http://127.0.0.1:8787', name, table, count });
  } else if (command === 'verify') {
    const document = JSON.parse(readFileSync(file, 'utf8'));
    const receipt = document.receipt ?? document;
    const tournament = Object.hasOwn(receipt, 'start');
    if (!(tournament ? verifyTournamentHand(receipt) : verifyReceipt(receipt))) throw new Error('Receipt did not replay');
    const anchor = tournament ? receipt.anchor : receipt.checkpoint;
    if (name === '--live') {
      if (anchor?.genesis !== FLOP_GENESIS) throw new Error('No FLOP Testnet checkpoint');
      const { deal } = await readCheckpoint(anchor.height);
      if (deal?.hash !== anchor.hash) throw new Error('FLOP checkpoint did not match');
    }
    console.log(`Verified ${receipt.id} ${tournament ? receipt.commitment : receipt.digest}${name === '--live' ? ' against FLOP Testnet' : ''}`);
  } else throw new Error('Unknown agent command');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
