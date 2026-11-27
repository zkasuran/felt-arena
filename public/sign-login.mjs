// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
// Run locally with Node.js. The only output is the signature for this login request.
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { stdin, stdout, stderr } from 'node:process';
import { createInterface } from 'node:readline/promises';

async function main() {
  const [keyFile, challengeFile, expectedOrigin] = process.argv.slice(2);
  if (!keyFile || !challengeFile || !expectedOrigin)
    throw Error('Usage: node sign-login.mjs KEY.pem felt-login.txt https://felt-arena.vercel.app');
  if (statSync(challengeFile).size > 2048 || statSync(keyFile).size > 8192)
    throw Error('Unexpected file size');
  const origin = new URL(expectedOrigin).origin;
  const text = readFileSync(challengeFile, 'utf8');
  const key = createPrivateKey({ key: readFileSync(keyFile), passphrase: process.env.FELT_KEY_PASSPHRASE });
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Use your Ed25519 DID key');
  const raw = Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url');
  let n = BigInt('0xed01' + raw.toString('hex')),
    encoded = '';
  while (n) {
    encoded = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + encoded;
    n /= 58n;
  }
  const lines = text.split('\n');
  if (
    lines.length !== 12 ||
    lines[0] !== `${new URL(origin).host} wants you to sign in with your Ed25519 DID:` ||
    lines[1] !== 'did:key:z' + encoded ||
    lines[2] !== '' ||
    lines[3] !==
      'Authorize this browser to play poker for 8 hours. No transactions or spending permission.' ||
    lines[4] !== '' ||
    lines[5] !== `URI: ${origin}/` ||
    lines[6] !== 'Version: 1' ||
    !/^Nonce: [a-f0-9]{64}$/.test(lines[7]) ||
    !/^Issued At: \d{4}-\d\d-\d\dT[\d:.]+Z$/.test(lines[8]) ||
    !/^Expiration Time: \d{4}-\d\d-\d\dT[\d:.]+Z$/.test(lines[9]) ||
    lines[10] !== 'Resources:' ||
    !/^- did:key:z6Mk[1-9A-HJ-NP-Za-km-z]{44}$/.test(lines[11]) ||
    !(Date.parse(lines[9].slice(17)) > Date.now())
  )
    throw Error('Challenge is expired or does not match the origin, DID or login format.');
  const ui = createInterface({ input: stdin, output: stderr });
  try {
    stderr.write(text + '\n');
    if ((await ui.question('Sign this browser login? Type yes: ')).trim() !== 'yes') throw Error('Cancelled');
  } finally {
    ui.close();
  }
  stdout.write(sign(null, Buffer.from(text), key).toString('base64url') + '\n');
}
main().catch((error) => {
  stderr.write(error.message + '\n');
  process.exitCode = 1;
});
