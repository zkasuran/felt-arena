// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createPublicKey, sign, verify } from 'node:crypto';

const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const prefix = 'did:key:z';
const codec = Buffer.from([0xed, 0x01]);

export function didKey(key) {
  const jwk = createPublicKey(key).export({ format: 'jwk' });
  if (jwk.crv !== 'Ed25519') throw new Error('Expected an Ed25519 key');
  let number = BigInt('0x' + Buffer.concat([codec, Buffer.from(jwk.x, 'base64url')]).toString('hex'));
  let text = '';
  while (number > 0n) {
    text = alphabet[Number(number % 58n)] + text;
    number /= 58n;
  }
  return prefix + text;
}

export function publicKey(did) {
  if (typeof did !== 'string' || !/^did:key:z[1-9A-HJ-NP-Za-km-z]{47}$/.test(did)) return null;
  let number = 0n;
  for (const char of did.slice(prefix.length)) number = number * 58n + BigInt(alphabet.indexOf(char));
  const bytes = Buffer.from(number.toString(16).padStart(68, '0'), 'hex');
  if (bytes.length !== 34 || !bytes.subarray(0, 2).equals(codec)) return null;
  return createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: bytes.subarray(2).toString('base64url') } });
}

export const signText = (key, text) => sign(null, Buffer.from(text), key).toString('base64url');

export function verifyText(key, text, encoded) {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(encoded)) return false;
  const bytes = Buffer.from(encoded, 'base64url');
  return bytes.toString('base64url') === encoded && verify(null, Buffer.from(text), key, bytes);
}
