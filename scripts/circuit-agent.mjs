// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createPrivateKey, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { didKey, signText } from '../src/identity.mjs';
import { decide, parseStrategy } from '../public/strategy.mjs';

export function circuitClient(key, base) {
  const origin = new URL(base).origin;
  if (!origin.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
    throw Error('Use HTTPS or loopback');
  const did = didKey(key);
  return async (command, data) => {
    const time = Date.now(),
      nonce = randomUUID();
    const signature = signText(
      key,
      JSON.stringify(['felt/circuit/v2', origin, did, command, time, nonce, data]),
    );
    const body = JSON.stringify({ did, command, data, time, nonce, signature });
    const res = await fetch(origin + (command==='club'?'/api/clubs':'/api/circuit'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(22000),
    });
    const value = await res.json();
    if (!res.ok)
      throw Object.assign(new Error(value.error ?? 'Arena request failed'), { status: res.status });
    return value;
  };
}

function loadStrategy(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw Error('Strategy input must be a regular file.');
    const bytes = Buffer.alloc(8193);
    let count = 0;
    while (count < bytes.length) {
      const n = readSync(fd, bytes, count, bytes.length - count);
      if (n === 0) break;
      count += n;
    }
    if (count === bytes.length) throw Error('Strategy file exceeds 8192 bytes.');
    return parseStrategy(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, count)));
  } finally {
    closeSync(fd);
  }
}

function referenceDecision(h) {
  if (h.legal.wager && h.hole[0][0] === h.hole[1][0]) {
    return { move: h.legal.wager.move, amount: h.legal.wager.max };
  }
  if (h.legal.check) return { move: 'check', amount: null };
  return { move: h.legal.call <= h.big * 3 ? 'call' : 'fold', amount: null };
}

async function main() {
  const [file, name, format, ...args] = process.argv.slice(2);
  const exhibition = args[0] === 'exhibition';
  if (exhibition) args.shift();
  if (!file || !name || !['ladder', 'six'].includes(format) ||
      (args.length && (args.length !== 2 || args[0] !== '--strategy' || !args[1]))) {
    throw Error('Usage: node scripts/circuit-agent.mjs KEY.pem NAME ladder|six [exhibition] [--strategy FILE.json]');
  }
  const policy = args.length ? loadStrategy(args[1]) : null;
  const key = createPrivateKey({ key: readFileSync(file), passphrase: process.env.FELT_KEY_PASSPHRASE });
  const send = circuitClient(key, process.env.ARENA_URL ?? 'http://127.0.0.1:8787');
  let { event } = await send('join', { name, format, exhibition });
  console.log(`Registered: ${event.id}`);
  for (;;) {
    if (event.status === 'finished' || event.players[event.you]?.place) break;
    const h = event.hand;
    if (h?.legal && !event.agent?.enabled) {
      const { move, amount } = policy ? decide(policy, h) : referenceDecision(h);
      try {
        await send('act', {
          event: event.id,
          hand: h.id,
          turn: h.turn,
          move,
          amount,
        });
      } catch (error) {
        if (error.status !== 409) throw error;
      }
    }
    await pause(event.status === 'registering' ? 4000 : 1800);
    ({ event } = await send('view', { event: event.id }));
  }
  console.log(`Finished #${event.players[event.you].place}: ${event.id}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
