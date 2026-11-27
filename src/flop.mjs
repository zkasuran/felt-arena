// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
export const FLOP_RPC = 'wss://testnet.flop.network/';
export const FLOP_GENESIS = '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800';
const hashPattern = /^0x[a-fA-F0-9]{64}$/;

export async function readFinality(target, endpoint = FLOP_RPC) {
  const ws = new WebSocket(endpoint);
  const deadline = AbortSignal.timeout(5000);
  const stop = () => ws.close();
  deadline.addEventListener('abort', stop, { once: true });
  try {
    const request = (method, params = []) => new Promise((resolve, reject) => {
      const id = ++serial;
      function done(error, value) {
        ws.removeEventListener('message', receive);
        ws.removeEventListener('error', failed);
        ws.removeEventListener('close', failed);
        ws.removeEventListener('open', send);
        if (error) reject(error);
        else resolve(value);
      }
      const failed = () => done(new Error('Testnet RPC disconnected'));
      const send = () => ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      function receive(event) {
        if (typeof event.data !== 'string' || event.data.length > 8192) {
          done(new Error('Testnet RPC response exceeds bound'));
          return;
        }
        try {
          const reply = JSON.parse(event.data);
          if (reply?.id !== id) return;
          if (reply.jsonrpc !== '2.0' || reply.error || !Object.hasOwn(reply, 'result')) throw new Error('Invalid Testnet RPC reply');
          done(null, reply.result);
        } catch (error) { done(error); }
      }
      if (deadline.aborted || ws.readyState > WebSocket.OPEN) return failed();
      ws.addEventListener('message', receive);
      ws.addEventListener('error', failed);
      ws.addEventListener('close', failed);
      if (ws.readyState === WebSocket.OPEN) send();
      else ws.addEventListener('open', send, { once: true });
    });
    let serial = 0;
    const genesis = await request('chain_getBlockHash', [0]);
    if (genesis !== FLOP_GENESIS) throw new Error('Unexpected FLOP Testnet genesis');
    const hash = await request('chain_getFinalizedHead');
    if (!hashPattern.test(hash)) throw new Error('Invalid finalized hash');
    const header = await request('chain_getHeader', [hash]);
    const height = /^0x[0-9a-f]{1,13}$/i.test(header?.number) ? Number(header.number) : NaN;
    if (!Number.isSafeInteger(height) || height < 1) throw new Error('Invalid finalized height');
    const snapshot = { genesis, hash: hash.toLowerCase(), height, checkedAt: Date.now() };
    if (target && target <= height) {
      const targetHash = target === height ? hash : await request('chain_getBlockHash', [target]);
      if (!hashPattern.test(targetHash)) throw new Error('Expected a finalized block hash');
      snapshot.deal = { height: target, hash: targetHash.toLowerCase(), genesis };
    }
    return snapshot;
  } finally {
    deadline.removeEventListener('abort', stop);
    ws.close();
  }
}
