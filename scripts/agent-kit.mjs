// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

// A fixed distribution list keeps account data and server-only dependencies out of the kit.
const sources = [
  'LICENSE', 'NOTICE', 'public/circuit-guide.md', 'public/strategy.mjs', 'public/strategy-presets.mjs',
  'scripts/agent.mjs', 'scripts/circuit-agent.mjs', 'scripts/felt-mcp.mjs', 'scripts/mcp-tools.mjs',
  'src/identity.mjs', 'src/flop.mjs', 'src/holdem.mjs', 'src/poker.mjs', 'src/tournament-hand.mjs',
  'src/tournament-checkpoint.mjs', 'docs/testnet-hand.json',
];

// USTAR regular files. Fixed permissions, timestamp and ordering make the bytes reproducible.
// All names come from the distribution list and fit the 100-byte legacy path field.
function tarHeader(path, size) {
  const header = Buffer.alloc(512);
  const octal = (offset, length, value) => header.write(value.toString(8).padStart(length - 1, '0') + '\0', offset, length, 'ascii');
  header.write(path, 0, 100, 'ascii');
  octal(100, 8, 0o644);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, size);
  octal(136, 12, 0);
  header.fill(32, 148, 156);
  header.write('0', 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  return header;
}

export function buildAgentKit() {
  const chunks = [];
  for (const path of sources.toSorted()) {
    const data = readFileSync(new URL('../' + path, import.meta.url));
    chunks.push(tarHeader('felt-agent-kit/' + path, data.length), data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}
