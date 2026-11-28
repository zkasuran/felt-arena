// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { FLOP_GENESIS, readFinality } from './flop.mjs';

// Independently checked against WSS and HTTPS at release. A known hash is a reproducible
// shuffle input, not the source of secret entropy. The server always supplies a fresh seed.
const releaseAnchor = {
  genesis: FLOP_GENESIS,
  height: 232199,
  hash: '0x7fd76c504bd4607065eae86c255426fa918a73bd91ce36cb4dcb613f9b4ede2b',
  checkedAt: 1795766166262,
};

async function httpsFinality(target) {
  const signal = AbortSignal.timeout(target ? 18_000 : 8500);
  async function rpc(id, method, params) {
    const res = await fetch('https://testnet.flop.network/', {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    if (!res.ok) throw Error('RPC unavailable');
    const text = await res.text();
    if (text.length > 8192) throw Error('RPC response too large');
    const reply = JSON.parse(text);
    if (reply.id !== id || reply.jsonrpc !== '2.0' || reply.error) throw Error('Invalid RPC reply');
    return reply.result;
  }
  const [genesis, hash] = await Promise.all([
    rpc(1, 'chain_getBlockHash', [0]),
    rpc(2, 'chain_getFinalizedHead', []),
  ]);
  if (genesis !== FLOP_GENESIS || !/^0x[a-f0-9]{64}$/i.test(hash)) throw Error('Invalid Testnet identity');
  const header = await rpc(3, 'chain_getHeader', [hash]);
  if (!/^0x[0-9a-f]{1,12}$/i.test(header?.number) || Number(header.number) < 1) throw Error('Invalid height');
  const height = Number(header.number);
  const snapshot = { genesis, hash, height, checkedAt: Date.now() };
  if (Number.isSafeInteger(target) && target > 0 && target <= height) {
    const block = target === height ? hash : await rpc(4, 'chain_getBlockHash', [target]);
    if (!/^0x[a-f0-9]{64}$/i.test(block)) throw Error('Invalid block hash');
    snapshot.deal = { genesis, height: target, hash: block };
  }
  return snapshot;
}

export const readCheckpoint = (target) => Promise.any([httpsFinality(target), readFinality(target)]);

let checked,
  expires = 0;
export async function checkpoint() {
  if (checked && Date.now() < expires) return checked;
  try {
    const { genesis, height, hash, checkedAt } = await readCheckpoint();
    checked = { genesis, height, hash, checkedAt, source: 'rpc' };
  } catch {
    checked = checked && checked.source !== 'release'
      ? { ...checked, source: 'saved' }
      : { ...releaseAnchor, source: 'release' };
  }
  expires = Date.now() + 30_000;
  return checked;
}
