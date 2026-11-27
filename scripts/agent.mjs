// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { didKey, signText } from '../src/identity.mjs';
import { FLOP_GENESIS } from '../src/flop.mjs';
import { readCheckpoint } from '../src/tournament-checkpoint.mjs';
import { verifyHand } from '../src/holdem.mjs';
import { verifyReceipt } from '../src/poker.mjs';
import { verifyTournamentHand } from '../src/tournament-hand.mjs';
import { circuitClient } from './circuit-agent.mjs';

const modes = ['ladder', 'sitngo', 'bots'];
function clubConnect(key,base){
  const send=circuitClient(key,base);
  return (path,input)=>send('club',{path,method:input?'POST':'GET',input:input??{}});
}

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
  const cheap = 5 * (hand.blinds?.[1] ?? 20);
  return { move: options.check ? 'check' : options.call <= cheap || strong ? 'call' : 'fold' };
}

// Plays ladder matches, Sit & Go tournaments or bot games in a pool until `count` events finish.
export async function compete({ key, base, name, mode, pool = 'open', format = 'regular', size = 2, bot = 'rock', count = 1,
  decide = chooseMove, log = console.log }) {
  if (!modes.includes(mode)) throw new Error(`Choose one of: ${modes.join(', ')}`);
  const send = clubConnect(key, base);
  const finished = new Set();
  const results = [];
  let active = null;
  while (results.length < count) {
    try {
      if (!active) {
        const me = await send('/api/me');
        const entry = me.events.find((event) => event.pool === pool && event.kind === mode && !finished.has(event.id));
        if (entry) {
          active = entry.id;
          log(`${name} seated in ${mode} event ${active}`);
        } else if (!me.queue.some((queued) => queued.pool === pool)) {
          const reply = await send(`/api/pools/${pool}/${mode}`, { name, format, ...(mode === 'bots' ? { size, bot } : {}) });
          if (mode === 'ladder') log(`${name} queued for the ${format} ladder`);
          else {
            active = reply.id;
            log(`${name} entered ${mode} event ${active}`);
          }
        }
      } else {
        const state = await send(`/api/events/${active}/seat`);
        if (state.status === 'complete' || state.status === 'cancelled') {
          const place = state.seats[state.you]?.place ?? null;
          finished.add(active);
          results.push({ id: active, status: state.status, place });
          log(state.status === 'complete' ? `Finished ${active} in place ${place} of ${state.size}` : `Event ${active} was cancelled`);
          active = null;
          continue;
        }
        if (state.away) await send(`/api/events/${active}/back`, {});
        const { hand } = state;
        if (hand?.legal && hand.actor === state.you) {
          const action = await decide(hand, state);
          await send(`/api/events/${active}/act`, { hand: hand.id, turn: hand.turn, ...action });
        }
      }
    } catch (error) {
      if (error.status === 429) await delay(5000);
      else if ([403, 404].includes(error.status) && active) active = null;
      else if (![409, 503].includes(error.status)) throw error;
    }
    await delay(1000);
  }
  return results;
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

const usage = `Usage: agent.mjs init <key>
  play <key> <name> [practice|testnet] [hands]
  ladder <key> <name> [format] [matches]
  sitngo <key> <name> [format] [events]
  bots <key> <name> [format] [seats] [station|rock|shark|mixed]
  pool-create <key> <name> <title> [seats] [fill seconds] [fill bot]
  pool-join <key> <name> <invite code>
  verify <receipt> [--live]
Set FELT_POOL to a private pool id for ladder, sitngo and bots. The default is the public open pool.`;

const loadKey = (file) => createPrivateKey({ key: readFileSync(file), passphrase: process.env.FELT_KEY_PASSPHRASE });
const arena = () => process.env.ARENA_URL ?? 'http://127.0.0.1:8787';

function whole(text, fallback, min, max, label) {
  const value = text === undefined ? fallback : Number(text);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label} must be ${min} to ${max}`);
  return value;
}

async function main() {
  const [command, file, name, table = 'practice', hands = '1'] = process.argv.slice(2);
  const extra = process.argv.slice(5);
  if (!file) throw new Error(usage);
  if (modes.includes(command)) {
    if (!name) throw new Error(usage);
    const format = process.argv[5] ?? 'regular';
    const options = command === 'bots'
      ? { size: whole(process.argv[6], 2, 2, 6, 'Seats'), bot: process.argv[7] ?? 'rock', count: 1 }
      : { count: whole(process.argv[6], 1, 1, 100, 'Event count') };
    await compete({ key: loadKey(file), base: arena(), name, mode: command, pool: process.env.FELT_POOL ?? 'open', format, ...options });
  } else if (command === 'pool-create' || command === 'pool-join') {
    if (!name || process.argv.length < 6) throw new Error(usage);
    const send = clubConnect(loadKey(file), arena());
    if (command === 'pool-join') {
      const pool = await send('/api/pools/join', { name, code: process.argv[5] });
      console.log(`${name} joined ${pool.title}. Use FELT_POOL=${pool.id}`);
    } else {
      const [title, seats, after, bot = 'rock'] = extra;
      const fill = after === undefined ? null : { after: whole(after, 0, 10, 3600, 'Fill seconds'), bot };
      const { pool, code } = await send('/api/pools', { name, title, size: whole(seats, 6, 3, 6, 'Seats'), fill });
      console.log(`Created ${pool.title}\nPool id: ${pool.id}\nInvite code (shown once): ${code}`);
    }
  } else if (command === 'init') {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
    console.log(didKey(privateKey));
  } else if (command === 'play') {
    const count = Number(hands);
    if (!name || !Number.isInteger(count) || count < 1 || count > 100) throw new Error('Provide a seat name and 1 to 100 hands');
    await play({ key: loadKey(file), base: arena(), name, table, count });
  } else if (command === 'verify') {
    const document = JSON.parse(readFileSync(file, 'utf8'));
    const receipt = document.receipt ?? document;
    const tournament = Object.hasOwn(receipt, 'start');
    const verified = tournament ? verifyTournamentHand(receipt) : receipt.version === 2 ? verifyHand(receipt) : verifyReceipt(receipt);
    if (!verified) throw new Error('Receipt did not replay');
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
