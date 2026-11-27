// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createPrivateKey, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { didKey, signText } from '../src/identity.mjs';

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

async function main() {
  const [file, name, format, mode] = process.argv.slice(2);
  if (!file || !name || !['ladder', 'six'].includes(format))
    throw Error('Usage: npm run circuit -- KEY.pem NAME ladder|six [exhibition]');
  const key = createPrivateKey({ key: readFileSync(file), passphrase: process.env.FELT_KEY_PASSPHRASE });
  const send = circuitClient(key, process.env.ARENA_URL ?? 'http://127.0.0.1:8787');
  let { event } = await send('join', { name, format, exhibition: mode === 'exhibition' });
  console.log(`Registered: ${event.id}`);
  for (;;) {
    if (event.status === 'finished' || event.players[event.you]?.place) break;
    const h = event.hand;
    if (h?.legal) {
      const shove = h.legal.wager && h.hole[0][0] === h.hole[1][0];
      const move = shove
        ? h.legal.wager.move
        : h.legal.check
          ? 'check'
          : h.legal.call <= h.big * 3
            ? 'call'
            : 'fold';
      try {
        await send('act', {
          event: event.id,
          hand: h.id,
          turn: h.turn,
          move,
          amount: shove ? h.legal.wager.max : null,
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
