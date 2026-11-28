// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { browserSeat } from './seat-key.mjs';

const labels = {
  did: 'Existing DID',
  flop: 'FLOP wallet',
  ethereum: 'Ethereum wallet',
  device: 'Browser seat',
};
const evmProviders = new Map();
window.addEventListener('eip6963:announceProvider', ({ detail }) => {
  if (detail?.provider?.request && typeof detail.info?.uuid === 'string')
    evmProviders.set(detail.info.uuid, detail);
});
const remembered = () => {
  try {
    return localStorage.getItem('felt-login-kind');
  } catch {
    return null;
  }
};
const remember = (value) => {
  try {
    localStorage.setItem('felt-login-kind', value);
  } catch {
    /* Optional preference. */
  }
};
const hexText = (text) =>
  '0x' + Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('');

async function loginApi(body) {
  const res = await fetch('/api/login', {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const value = await res.json();
  if (!res.ok) throw Error(value.error ?? 'Could not reach the sign-in service.');
  return value;
}
function withSession(device, s) {
  if (!device || s.delegate !== device.did)
    throw Error('This session belongs to a different browser key. Sign in again.');
  return { ...s, login: true, key: device.key };
}
export async function restoreSeat() {
  const preference = remembered();
  if (preference === 'out') return null;
  const device = await browserSeat(false);
  if (!device || preference === 'device') return device ?? null;
  try {
    const { session } = await loginApi();
    if (session) return withSession(device, session);
  } catch (error) {
    if (preference === 'external' || !device) throw error;
  }
  return preference === 'external' ? null : device;
}

// All interpolated values here are assigned as text or form values. Provider names are untrusted.
export function loginDialog({ dialog, seat, onChange, inform, version }) {
  const panel = dialog.querySelector('#entry-body');
  let generation = 0,
    continuation = null,
    choice,
    verifying = false;
  dialog.addEventListener('cancel', (event) => {
    if (verifying) event.preventDefault();
  });
  function status(text) {
    const region = panel.querySelector('[data-login-status]');
    if (region) region.textContent = text;
  }
  function show(markup) {
    generation++;
    panel.innerHTML = markup + '<p class="hint login-status" role="status" data-login-status></p>';
    if (!dialog.open) dialog.showModal();
  }
  dialog.addEventListener('close', () => {
    generation++;
    continuation = null;
    choice = null;
  });
  function click(selector, fn) {
    const button = panel.querySelector(selector);
    button.onclick = async () => {
      button.disabled = true;
      const active = generation;
      try {
        await fn(active);
      } catch (e) {
        if (dialog.open && generation === active)
          status(e.code === 4001 ? 'Sign-in was cancelled in your wallet.' : e.message);
      } finally {
        button.disabled = false;
      }
    };
  }
  function back() {
    click('[data-back]', () => menu());
  }
  function done(identity, type) {
    const follow = continuation;
    continuation = null;
    remember(type);
    onChange(identity);
    // The native dialog's close event is asynchronous. Resume registration only afterwards.
    if (follow) dialog.addEventListener('close', () => follow(identity), { once: true });
    dialog.close();
  }
  // Set-Cookie applies before fetch resolves. Serialize account writes across tabs and let
  // a later explicit choice supersede an earlier UI response without publishing stale state.
  function accountAction(task) {
    const intent = crypto.randomUUID();
    const start = version();
    let shared = false;
    try {
      localStorage.setItem('felt-login-intent', intent);
      shared = true;
    } catch {
      /* Local tab only. */
    }
    const current = () =>
      shared ? localStorage.getItem('felt-login-intent') === intent : version() === start;
    const run = () => (current() ? task(current) : undefined);
    return navigator.locks ? navigator.locks.request('felt-account-write', run) : run();
  }
  async function deviceForLogin() {
    if (!seat() && !remembered()) remember('out');
    return browserSeat(true);
  }
  async function issue(method, account, device, chainId) {
    const c = await loginApi({ op: 'challenge', method, account, delegate: device.did, chainId });
    const lines = c.message?.split('\n') ?? [];
    const label = { did: 'Ed25519 DID', flop: 'FLOP wallet', ethereum: 'Ethereum account' }[method];
    if (
      lines[0] !== `${location.host} wants you to sign in with your ${label}:` ||
      lines[1] !== c.account ||
      lines[3] !==
        'Authorize this browser to play poker for 8 hours. No transactions or spending permission.' ||
      lines[5] !== `URI: ${location.origin}/` ||
      lines.at(-1) !== `- ${device.did}` ||
      !lines.includes(`Nonce: ${c.id}`) ||
      c.expires <= Date.now() ||
      (method === 'ethereum' &&
        (c.account.toLowerCase() !== account.toLowerCase() || !lines.includes(`Chain ID: ${chainId}`))) ||
      (method === 'did' && c.account !== account)
    )
      throw Error('The sign-in request does not match this account or browser.');
    return c;
  }
  async function finish(c, signature, device, active) {
    if (!dialog.open || generation !== active) return;
    verifying = true;
    const close = dialog.querySelector('.x');
    close.disabled = true;
    panel.inert = true;
    dialog.setAttribute('aria-busy', 'true');
    status(`Finishing sign-in as ${c.account}…`);
    try {
      await accountAction(async (current) => {
        const { session } = await loginApi({ op: 'finish', id: c.id, signature });
        if (!current()) return;
        const identity = withSession(device, session);
        if (!dialog.open || generation !== active) {
          remember('external');
          onChange(identity);
          inform(`Signed in as ${c.account}.`);
          return;
        }
        done(identity, 'external');
      });
    } finally {
      verifying = false;
      close.disabled = false;
      panel.inert = false;
      dialog.removeAttribute('aria-busy');
    }
  }
  function didForm() {
    show(
      '<button class="btnlink" data-back>← Sign-in options</button><h2>Use your existing DID</h2><p>Enter your public Ed25519 DID. Sign a short request with the key you already control.</p><label>Public did:key<input class="field" data-did autocomplete="off" spellcheck="false" placeholder="did:key:z6Mk…" maxlength="100"></label><button class="btn primary" data-request>Create sign-in request</button>',
    );
    back();
    panel.querySelector('[data-did]').focus();
    click('[data-request]', async (active) => {
      const did = panel.querySelector('[data-did]').value.trim();
      if (!/^did:key:z6Mk[1-9A-HJ-NP-Za-km-z]{44}$/.test(did))
        throw Error('Enter a full Ed25519 did:key beginning with did:key:z6Mk.');
      status('Preparing the request…');
      const device = await deviceForLogin();
      const c = await issue('did', did, device);
      if (!dialog.open || generation !== active) return;
      show(
        '<button class="btnlink" data-back>← Start over</button><h2>Sign the request</h2><p>Use your own signer on the exact UTF-8 bytes. The request expires in five minutes.</p><details><summary>View request</summary><pre class="code" data-message></pre></details><div class="actions"><button class="btn soft" data-file>Download request</button><a class="btn soft" href="/sign-login.mjs" download>Download local signer</a></div><pre class="code" data-command></pre><label>Signature (base64url)<input class="field" data-proof maxlength="100" autocomplete="off" spellcheck="false"></label><button class="btn primary" data-finish>Verify and sign in</button>',
      );
      back();
      panel.querySelector('[data-message]').textContent = c.message;
      panel.querySelector('[data-command]').textContent =
        `node sign-login.mjs YOUR-KEY.pem felt-login.txt ${location.origin}`;
      click('[data-file]', () => {
        const url = URL.createObjectURL(new Blob([c.message], { type: 'text/plain;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'felt-login.txt';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      });
      click('[data-finish]', async (active) => {
        const sig = panel.querySelector('[data-proof]').value.trim();
        if (!/^[\w-]{86}$/.test(sig))
          throw Error('Paste the 86-character base64url signature from your signer.');
        status('Verifying your signature…');
        await finish(c, sig, device, active);
      });
    });
  }
  function walletForm(method) {
    const native = method === 'flop';
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    const wallets = native
      ? Object.entries(window.injectedWeb3 ?? {})
          .filter(([, w]) => typeof w?.enable === 'function')
          .map(([name, provider]) => ({ name, provider }))
      : [...evmProviders.values()].map(({ info, provider }) => ({ name: info.name, provider }));
    if (!native && !wallets.length && window.ethereum?.request)
      wallets.push({ name: 'Browser Ethereum wallet', provider: window.ethereum });
    show(
      `<button class="btnlink" data-back>← Sign-in options</button><h2>${labels[method]}</h2><p>${native ? 'Use an sr25519 or Ed25519 account from a Substrate wallet extension.' : 'Use an externally owned account from your Ethereum wallet.'} Approve a sign-in message to play.</p><div data-wallet-fields></div>`,
    );
    back();
    if (!wallets.length) {
      status(
        native
          ? 'No Substrate wallet detected. Open the site in a wallet-enabled browser with Talisman, SubWallet or Polkadot.js.'
          : 'No Ethereum wallet detected. Open this site in your wallet browser or enable a wallet extension.',
      );
      return;
    }
    const fields = panel.querySelector('[data-wallet-fields]');
    fields.innerHTML =
      '<label>Wallet<select class="field" data-provider></select></label><button class="btn soft" data-connect>Connect wallet</button><div data-accounts></div>';
    const providers = fields.querySelector('select');
    wallets.forEach((w, i) => providers.add(new Option(w.name, String(i))));
    providers.onchange = () => {
      choice = null;
      fields.querySelector('[data-accounts]').replaceChildren();
    };
    click('[data-connect]', async (active) => {
      const index = providers.value,
        provider = wallets[index].provider;
      status('Choose an account in your wallet.');
      const injector = native ? await provider.enable('Felt Circuit') : null;
      const accounts = native
        ? (await injector.accounts.get()).filter((a) => !a.type || ['sr25519', 'ed25519'].includes(a.type))
        : (await provider.request({ method: 'eth_requestAccounts' })).map((address) => ({ address }));
      const network = native ? undefined : Number(await provider.request({ method: 'eth_chainId' }));
      if (!dialog.open || generation !== active || index !== providers.value) return;
      if (!accounts.length || (native && !injector.signer?.signRaw))
        throw Error('This wallet did not expose a supported message-signing account.');
      choice = { provider, injector, accounts, network };
      fields.querySelector('[data-accounts]').innerHTML =
        '<label>Account<select class="field" data-account></select></label><button class="btn primary" data-sign>Sign in with this account</button>';
      const select = fields.querySelector('[data-account]');
      accounts.forEach((a, i) =>
        select.add(new Option(`${a.name ? a.name + ' · ' : ''}${a.address}`, String(i))),
      );
      status(
        native
          ? 'FLOP Testnet identity.'
          : `Ethereum chain ${network}. Use this same chain to return to this seat.`,
      );
      click('[data-sign]', async (active) => {
        const selected = choice;
        const account = selected.accounts[Number(select.value)].address;
        const chainId = native
          ? undefined
          : Number(await selected.provider.request({ method: 'eth_chainId' }));
        if (chainId !== selected.network)
          throw Error('The wallet network changed. Connect again to confirm the network for this seat.');
        const device = await deviceForLogin();
        const c = await issue(method, account, device, chainId);
        if (!dialog.open || generation !== active || selected !== choice) return;
        status('Confirm the sign-in message in your wallet.');
        const sig = native
          ? (
              await selected.injector.signer.signRaw({
                address: account,
                data: hexText(c.message),
                type: 'bytes',
              })
            ).signature
          : await selected.provider.request({
              method: 'personal_sign',
              params: [hexText(c.message), account],
            });
        if (selected === choice) await finish(c, sig, device, active);
      });
    });
  }
  function menu() {
    const current = seat();
    show(
      `<div class="ey">Player identity</div><h2>${current ? 'Player account' : 'Sign in to play'}</h2><p>${current ? 'Your active seat identity:' : 'Use the identity that owns your seats and club memberships.'}</p>${current ? '<code class="hash detail" data-current></code>' : ''}<div class="login-options">
      <button class="login-method" data-did aria-label="Sign in with an existing DID"><span class="method-symbol" aria-hidden="true">ID</span><span><b>Existing DID</b><small>Sign locally with your Ed25519 key</small></span></button>
      <button class="login-method" data-flop aria-label="Connect FLOP wallet"><span class="method-symbol" aria-hidden="true">F</span><span><b>FLOP wallet</b><small>Substrate-compatible wallet</small></span></button>
      <button class="login-method" data-eth aria-label="Connect Ethereum wallet"><span class="method-symbol" aria-hidden="true">Ξ</span><span><b>Ethereum wallet</b><small>Sign with an Ethereum account</small></span></button>
      <button class="btnlink" data-device>Use this browser’s local seat</button>${current ? '<button class="btnlink" data-logout>Sign out</button>' : ''}</div>`,
    );
    if (current)
      panel.querySelector('[data-current]').textContent =
        `${labels[current.method ?? 'device']} · ${current.did}`;
    click('[data-did]', didForm);
    click('[data-flop]', () => walletForm('flop'));
    click('[data-eth]', () => walletForm('ethereum'));
    click('[data-device]', () =>
      accountAction(async (latest) => {
        try {
          await loginApi({ op: 'logout' });
        } catch (error) {
          if (current?.login || remembered() === 'external') throw error;
        }
        const local = await browserSeat(true);
        if (latest()) done(local, 'device');
      }),
    );
    if (current)
      click('[data-logout]', () =>
        accountAction(async (latest) => {
          await loginApi({ op: 'logout' });
          if (!latest()) return;
          continuation = null;
          done(null, 'out');
        }),
      );
  }
  return (after) => {
    continuation = after ?? null;
    menu();
  };
}
