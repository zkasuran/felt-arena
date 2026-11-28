// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { buildAgentKit } from './agent-kit.mjs';
await mkdir('dist', { recursive: true });
const localOnly = new Set(['classic.html', 'app.mjs', 'styles.css', 'skill.md']);
for (const name of localOnly) await rm(`dist/${name}`, { force: true });
for (const name of await readdir('public')) {
  if (!localOnly.has(name)) await cp(`public/${name}`, `dist/${name}`, { recursive: true });
}
await cp('SIGNATURE.json', 'dist/signature.json');
await writeFile('dist/felt-agent-kit.tgz', buildAgentKit());
