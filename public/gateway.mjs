// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { setupNavigation } from './room-nav.mjs';
import { STREETS, CONDITIONS, ACTIONS, parseStrategy, validateStrategy } from './strategy.mjs';

const $ = (id) => document.getElementById(id);
const form = $('gateway-form');
const inputs = ['endpoint', 'url-mode', 'model', 'key', 'prompt'].map($);
const byteLimit = 32 * 1024;
const timeoutMs = 30_000;
const instructions = [
  'Design a declarative Texas Hold’em strategy. Return exactly one JSON object without markdown or commentary.',
  'Example: {"version":"felt-strategy/v1","name":"Railbird","rules":[{"street":"preflop","when":"premium","action":"pot"}],"fallback":"check-fold"}.',
  'Use only those fields. Name: 1 to 32 printable ASCII characters. Rules: 1 to 16, in order of priority.',
  `Street: ${STREETS.join(', ')}. Condition (when): ${CONDITIONS.join(', ')}. Action: ${ACTIONS.join(', ')}.`,
  'The first applicable rule with a legal action wins. Fallback must be check-fold or check-call. Compact JSON must fit in 2048 UTF-8 bytes.',
].join('\n');

// Only these local errors can enter the UI. Provider errors and parser exceptions may contain secrets.
class DeskError extends Error {}

function resolveEndpoint(raw, exact) {
  const badAddress = 'Enter a full HTTPS URL without login details, a query or a fragment.';
  if (raw.length > 2048 || /[\s\\?#\x00-\x1f\x7f]/u.test(raw) || !/^https?:\/\/[^/@]+(?:\/|$)/i.test(raw)) {
    throw new DeskError(badAddress);
  }
  let url;
  try { url = new URL(raw); } catch { throw new DeskError(badAddress); }
  if (url.username || url.password) throw new DeskError(badAddress);
  const localHttp = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(raw);
  if (url.protocol !== 'https:' && !localHttp) throw new DeskError('Use HTTPS or a local HTTP server on localhost or 127.0.0.1.');

  const host = url.hostname.replace(/\.+$/, '');
  const arena = new URL(location.origin);
  const arenaHost = arena.hostname.replace(/\.+$/, '');
  const localHost = (name) => ['localhost', '[::1]', '0.0.0.0'].includes(name) || /^127(?:\.\d{1,3}){3}$/.test(name);
  const port = (address) => address.port || (address.protocol === 'https:' ? '443' : '80');
  const bothLocal = localHost(host) && localHost(arenaHost);
  const sameServer = bothLocal ? port(url) === port(arena) : host === arenaHost;
  if (url.origin === arena.origin || sameServer || /^felt-arena(?:-[a-z0-9-]+)?\.vercel\.app$/.test(host)) {
    throw new DeskError('Choose your model provider. Felt Circuit cannot receive a provider key.');
  }
  if (!exact && !/\/chat\/completions\/?$/.test(url.pathname)) {
    const base = url.pathname.replace(/\/+$/, '') || '/v1';
    url.pathname = `${base}/chat/completions`;
  }
  return url.href;
}

async function readCompletion(response) {
  if (!response.ok) throw new DeskError(`The provider returned HTTP ${response.status}. Check its settings before authorizing another request.`);
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    throw new DeskError('The provider did not return a JSON chat completion. Check the endpoint path.');
  }
  const tooLarge = 'The reply exceeded the 32 KiB limit. No draft was kept.';
  if (Number(response.headers.get('content-length')) > byteLimit) throw new DeskError(tooLarge);
  if (!response.body) throw new DeskError('The provider returned an empty reply.');
  const reader = response.body.getReader();
  const buffer = new Uint8Array(byteLimit);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > byteLimit - size) throw new DeskError(tooLarge);
      buffer.set(value, size);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
    const choice = envelope.choices?.[0];
    if (!Array.isArray(envelope.choices) || (choice?.finish_reason != null && choice.finish_reason !== 'stop')) {
      throw new Error();
    }
    return parseStrategy(choice?.message?.content);
  } catch {
    throw new DeskError('The reply did not contain a complete felt-strategy/v1 JSON strategy. No draft was kept.');
  }
}

async function requestStrategy({ endpoint, model, prompt }, key, signal) {
  if ([endpoint, model, prompt].some((field) => field.includes(key))) {
    throw new DeskError('Keep the API key in the key field only. Edit the request and authorize it again.');
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    referrer: '',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: instructions }, { role: 'user', content: prompt }],
      stream: false,
      max_completion_tokens: 1024,
    }),
  });
  const strategy = await readCompletion(response);
  if (strategy.name.includes(key) || JSON.stringify(strategy).includes(key)) {
    throw new DeskError('The reply contained the provider key. No draft was kept.');
  }
  return strategy;
}

let approved = null;
let active = null;
let candidate = null;
let openingOwner;
try { openingOwner = sessionStorage.getItem('felt-ai-owner'); } catch { /* Copy still works without tab storage. */ }

function settings() {
  const endpoint = resolveEndpoint($('endpoint').value.trim(), $('url-mode').value === 'exact');
  const model = $('model').value.trim();
  const prompt = $('prompt').value.trim();
  if (!model || model.length > 160 || /[^\x21-\x7e]/.test(model)) throw new DeskError('Enter a model ID without spaces or control characters.');
  if (!prompt || prompt.length > 2000) throw new DeskError('Describe your playing style in up to 2,000 characters.');
  if (!/^[\x21-\x7e]{1,4096}$/.test($('key').value)) throw new DeskError('Enter your provider key without spaces or line breaks.');
  return { endpoint, model, prompt };
}

function refreshConsent() {
  approved = null;
  $('consent').checked = false;
  $('send').disabled = true;
  $('consent').disabled = true;
  $('ready-hint').textContent = active ? 'Authorization used.' : 'Complete the fields above to unlock authorization.';
  try {
    const raw = $('endpoint').value.trim();
    $('destination').textContent = raw ? resolveEndpoint(raw, $('url-mode').value === 'exact') : 'Enter your provider URL above.';
  } catch (error) {
    $('destination').textContent = error instanceof DeskError ? error.message : 'Enter a valid provider URL.';
    return;
  }
  if (!active && $('endpoint').value) {
    try {
      settings();
      $('consent').disabled = false;
      $('ready-hint').textContent = 'Ready for your authorization.';
    } catch (error) {
      if (error instanceof DeskError) $('ready-hint').textContent = error.message;
    }
  }
}

function resetPreview() {
  candidate = null;
  $('draft').hidden = true;
  $('empty-preview').hidden = false;
  $('preview-note').textContent = 'Your draft appears here after a valid reply. You choose whether to keep it.';
  $('rules').replaceChildren();
  $('draft-name').textContent = '';
  $('fallback').textContent = '';
  $('draft-status').textContent = '';
  $('json').value = '';
  $('json-details').open = false;
}

function showPreview(strategy) {
  candidate = validateStrategy(strategy);
  $('draft-name').textContent = candidate.name;
  $('rules').replaceChildren(...candidate.rules.map(({ street, when, action }) => {
    const item = document.createElement('li');
    const move = document.createElement('strong');
    move.textContent = action.replaceAll('-', ' ');
    item.append(`${street === 'any' ? 'Any street' : street} · ${when.replaceAll('-', ' ')} → `, move);
    return item;
  }));
  $('fallback').textContent = `If no rule applies: check if possible. Otherwise ${candidate.fallback === 'check-fold' ? 'fold' : 'call'}.`;
  $('json').value = JSON.stringify(candidate, null, 2);
  $('preview-note').textContent = 'Read the rules in order. The first match with a legal move wins.';
  $('empty-preview').hidden = true;
  $('draft').hidden = false;
  $('preview-heading').focus();
}

function setBusy(busy) {
  for (const input of inputs) input.disabled = busy;
  $('clear').textContent = busy ? 'Cancel and clear' : 'Clear form';
  $('send').textContent = busy ? 'Waiting for provider…' : 'Send one request';
  refreshConsent();
}

form.addEventListener('input', (event) => {
  if (event.target === $('consent')) return;
  if (event.target === $('endpoint') || event.target === $('url-mode')) $('key').value = '';
  $('request-status').textContent = '';
  refreshConsent();
});

$('consent').addEventListener('change', () => {
  try {
    approved = $('consent').checked ? settings() : null;
    if (approved && approved.endpoint !== $('destination').textContent) {
      $('key').value = '';
      refreshConsent();
      $('request-status').textContent = 'The destination changed. Enter the key for this provider before authorizing.';
    }
  } catch { refreshConsent(); }
  $('send').disabled = !approved;
  if (!$('consent').disabled) $('ready-hint').textContent = approved ? 'One request authorized.' : 'Ready for your authorization.';
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (active || !$('consent').checked || !approved) return;
  let request;
  try {
    request = settings();
    if (request.endpoint !== approved.endpoint || request.model !== approved.model || request.prompt !== approved.prompt) {
      throw new DeskError('The request changed. Review the destination and authorize it again.');
    }
  } catch (error) {
    $('key').value = '';
    refreshConsent();
    $('request-status').textContent = error instanceof DeskError ? error.message : 'Review the request and try again.';
    return;
  }
  resetPreview();
  const controller = new AbortController();
  active = controller;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const key = $('key').value;
  $('key').value = '';
  setBusy(true);
  $('request-status').textContent = 'Waiting for your provider. The key field has been cleared.';
  try {
    const strategy = await requestStrategy(request, key, controller.signal);
    if (active !== controller) return;
    showPreview(strategy);
    $('request-status').textContent = 'Draft ready to review. Nothing has been saved or entered in a tournament.';
  } catch (error) {
    if (active !== controller) return;
    let message = 'Could not read the reply. Check connectivity and that the provider allows CORS for JSON POST with Authorization. Redirects are blocked. No request was retried.';
    if (controller.signal.aborted) message = 'The 30-second time limit expired. No request was retried.';
    else if (error instanceof DeskError) message = error.message;
    $('request-status').textContent = message;
  } finally {
    clearTimeout(timer);
    controller.abort(); // Also stop any unread response body after rejecting its headers or size.
    if (active === controller) {
      active = null;
      setBusy(false);
    }
  }
});

function clearDesk() {
  active?.abort();
  active = null;
  form.reset();
  $('key').value = '';
  resetPreview();
  setBusy(false);
  $('request-status').textContent = '';
}

$('clear').addEventListener('click', () => {
  const wasActive = Boolean(active);
  clearDesk();
  $('request-status').textContent = wasActive ? 'Request canceled and form cleared. Your provider may already have processed it.' : 'Form and preview cleared.';
  $('endpoint').focus();
});
window.addEventListener('pagehide', clearDesk);

$('copy').addEventListener('click', async () => {
  if (!candidate) return;
  const current = candidate;
  const text = JSON.stringify(validateStrategy(current), null, 2);
  try {
    await navigator.clipboard.writeText(text);
    if (candidate === current) $('draft-status').textContent = 'Strategy JSON copied.';
  } catch {
    if (candidate !== current) return;
    $('json-details').open = true;
    $('json').value = text;
    $('json').focus();
    $('json').select();
    $('draft-status').textContent = 'Clipboard access is unavailable. Copy the selected strategy JSON.';
  }
});

$('return').addEventListener('click', () => {
  if (!candidate) return;
  try {
    if (openingOwner === undefined || openingOwner?.length > 512 || sessionStorage.getItem('felt-ai-owner') !== openingOwner) {
      throw new DeskError('The Studio owner could not be confirmed. Copy the JSON to import it yourself.');
    }
    sessionStorage.setItem('felt-ai-draft', JSON.stringify({ owner: openingOwner ?? '', strategy: validateStrategy(candidate) }));
    location.assign('/#studio');
  } catch (error) {
    $('draft-status').textContent = error instanceof DeskError ? error.message : 'Tab storage is unavailable. Copy the JSON to import it in Studio.';
  }
});

setupNavigation(document.querySelector('nav'));
function renderTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  $('theme').setAttribute('aria-pressed', String(dark));
  $('theme').textContent = dark ? '☀' : '◐';
}
$('theme').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('felt-theme', theme); } catch { /* Keep the current document theme. */ }
  renderTheme();
});
renderTheme();
clearDesk();
