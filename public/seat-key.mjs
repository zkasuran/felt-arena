// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
function database() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('felt-circuit', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function request(op) {
  return new Promise((resolve, reject) => {
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}
export async function browserSeat(create = false) {
  const db = await database();
  try {
    const stored = await request(db.transaction('keys').objectStore('keys').get('seat'));
    if (stored || !create) return stored;
    const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
    const bytes = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    let n = 0xed01n;
    for (const byte of bytes) n = n * 256n + BigInt(byte);
    const digits = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let encoded = '';
    while (n) {
      encoded = digits[Number(n % 58n)] + encoded;
      n /= 58n;
    }
    const seat = { did: 'did:key:z' + encoded, key: pair.privateKey };
    const tx = db.transaction('keys', 'readwrite');
    const store = tx.objectStore('keys');
    const current = await request(store.get('seat'));
    if (current) return current;
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      store.add(seat, 'seat');
    });
    return seat;
  } finally {
    db.close();
  }
}
export async function signed(seat, command, data) {
  const time = Date.now(),
    nonce = crypto.randomUUID();
  const text = JSON.stringify(['felt/circuit/v2', location.origin, seat.did, command, time, nonce, data]);
  const bytes = new Uint8Array(await crypto.subtle.sign('Ed25519', seat.key, new TextEncoder().encode(text)));
  const signature = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return { command, data, time, nonce, did: seat.did, signature, ...(seat.login ? { login:true } : {}) };
}
