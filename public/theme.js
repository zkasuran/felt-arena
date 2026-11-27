// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  let theme = system;
  try {
    const saved = localStorage.getItem('felt-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch { /* The system preference still works. */ }
  document.documentElement.dataset.theme = theme;
})();
