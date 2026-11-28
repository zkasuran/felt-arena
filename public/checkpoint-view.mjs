// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { escapeText } from './room-view.mjs';

const sources = { rpc: 'RPC checkpoint', saved: 'Last verified RPC checkpoint', release: 'Verified release checkpoint' };
export function checkpointView(anchor) {
  if (!anchor || !Number.isSafeInteger(anchor.height) || !/^0x[a-f0-9]{64}$/.test(anchor.hash)) return '';
  const label = Object.hasOwn(sources, anchor.source) ? sources[anchor.source] : 'Recorded checkpoint';
  return `<details class="checkpoint"><summary>FLOP Testnet block ${anchor.height.toLocaleString()}</summary><p>${label}. The hash is a reproducible input to the dealer’s shuffle.</p><code class="hash">${escapeText(anchor.hash)}</code><p><a href="https://testnet.flopscan.io/blocks">Explore Testnet blocks ↗</a></p></details>`;
}
