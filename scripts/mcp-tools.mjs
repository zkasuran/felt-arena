// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { createPrivateKey } from 'node:crypto';
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { ACTIONS, CONDITIONS, STREETS, validateStrategy } from '../public/strategy.mjs';
import { PRESETS } from '../public/strategy-presets.mjs';
import { circuitClient } from './circuit-agent.mjs';

const object = (properties, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
});
const choice = (values) => ({ type: 'string', enum: values });
const empty = object({});
const strategy = object({
  version: choice(['felt-strategy/v1']),
  name: { type: 'string', minLength: 1, maxLength: 32, pattern: '^(?=.*[!-~])[ -~]{1,32}$' },
  rules: { type: 'array', minItems: 1, maxItems: 16,
    items: object({ street: choice(STREETS), when: choice(CONDITIONS), action: choice(ACTIONS) }) },
  fallback: choice(['check-fold', 'check-call']),
});
const uuid = { type: 'string', minLength: 36, maxLength: 36,
  pattern: '^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$' };
const counter = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const seatName = { type: 'string', minLength: 1, maxLength: 24, pattern: '^[\\w][\\w .-]{0,23}$' };
const moves = choice(['fold', 'check', 'call', 'bet', 'raise']);
const amount = { type: ['integer', 'null'], minimum: 1, maximum: Number.MAX_SAFE_INTEGER };

function tool(name, description, inputSchema, readOnlyHint, openWorldHint = true) {
  return { name, description, inputSchema, annotations: { readOnlyHint, openWorldHint } };
}

export const tools = [
  tool('felt_strategy_presets', 'List local starter strategies. No key or network needed.', empty, true, false),
  tool('felt_strategy_validate', 'Check a strategy offline and return its canonical form without saving it.',
    object({ strategy }), true, false),
  tool('felt_lobby', 'Read the public circuit lobby without a key. Reading can advance due turns at running tables.', empty, false),
  tool('felt_profile_get', 'Read the local signing identity’s private saved strategy and revision.', empty, true),
  tool('felt_profile_save', 'Save the owner’s strategy. Supply the revision from felt_profile_get or zero for a new profile. This does not enter a tournament.',
    object({ revision: { ...counter, maximum: Number.MAX_SAFE_INTEGER - 1 }, strategy }), false),
  tool('felt_join', 'Enter a tournament as the local signing identity. Set exhibition for house opponents. Omit strategy for manual play or supply rules for this event only.',
    object({ name: seatName, format: choice(['ladder', 'six']), exhibition: { type: 'boolean' }, strategy }, ['name', 'format']), false),
  tool('felt_view', 'Read the signed owner’s seat in an event. Omit event to find their seats in the lobby. Reading can advance due turns.',
    object({ event: uuid }, []), false),
  tool('felt_act', 'Play one manual move using the event, hand and turn from the latest seat view. Bet and raise need a legal street total. Omit amount or pass null for other moves.',
    object({ event: uuid, hand: uuid, turn: counter, move: moves, amount }, ['event', 'hand', 'turn', 'move']), false),
  tool('felt_pause', 'Pause the owner’s strategy in one event. The seat stays in play and turn deadlines still apply.',
    object({ event: uuid }), false),
  tool('felt_activate', 'Enable or replace the owner’s strategy in one event. Arena requests advance play until the strategy is paused or the event ends.',
    object({ event: uuid, strategy }), false),
];

export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
class ToolError extends Error {}

function validatedArgs(schema, args) {
  if (!isObject(args) || Object.keys(args).some((key) => !Object.hasOwn(schema.properties, key)))
    throw new ToolError('Use only the named arguments in the tool schema.');
  for (const key of schema.required) {
    if (!Object.hasOwn(args, key)) throw new ToolError(`Missing required argument: ${key}.`);
  }
  const data = {};
  for (const [key, value] of Object.entries(args)) {
    const field = schema.properties[key];
    if (field === strategy) {
      // The local validator reports rule indices and field constraints without quoting input values.
      try { data.strategy = validateStrategy(value); }
      catch (err) { throw new ToolError(err.message); }
      continue;
    }
    if (field.enum && !field.enum.includes(value)) throw new ToolError(`Choose ${key} from: ${field.enum.join(', ')}.`);
    if (field.type === 'boolean' && typeof value !== 'boolean') throw new ToolError(`${key} must be boolean.`);
    if (field.pattern && (typeof value !== 'string' || value.length < field.minLength || value.length > field.maxLength || !new RegExp(field.pattern).test(value)))
      throw new ToolError(`Invalid ${key}. Check its format in the tool schema.`);
    if (field.minimum !== undefined && !(field === amount && value === null) &&
        (!Number.isSafeInteger(value) || value < field.minimum || value > field.maximum))
      throw new ToolError(`${key} must be a safe integer in the advertised range.`);
    data[key] = value;
  }
  return data;
}

function ownerKey(file, passphrase) {
  if (!file) throw new ToolError('Owner tools require FELT_KEY_FILE in the local MCP process environment.');
  // Limit reads even if the file changes after stat. O_NONBLOCK also prevents a FIFO from hanging startup.
  const pem = Buffer.alloc(16 * 1024 + 1);
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) throw Error();
    let length = 0;
    while (length < pem.length) {
      const read = readSync(fd, pem, length, pem.length - length, null);
      if (!read) break;
      length += read;
    }
    if (!length || length === pem.length) throw Error();
    const key = createPrivateKey({ key: pem.subarray(0, length), format: 'pem', passphrase });
    if (key.asymmetricKeyType !== 'ed25519') throw Error();
    return key;
  } catch {
    throw new ToolError('Cannot open the configured Ed25519 PEM. Check FELT_KEY_FILE and FELT_KEY_PASSPHRASE locally.');
  } finally {
    pem.fill(0);
    if (fd !== undefined) closeSync(fd);
  }
}

export function arenaOrigin(base = 'https://felt-arena.vercel.app') {
  const url = new URL(base);
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if ((!loopback && url.protocol !== 'https:') || url.href !== url.origin + '/') throw Error('Invalid arena origin');
  return url.origin;
}

const MAX_HTTP_BYTES = 128 * 1024;
// circuitClient uses the process fetch. Install this once in the dedicated stdio executable so
// signed and public reads share the same fixed destination, deadline and decoded body limit.
export function arenaFetch(origin, fetchImpl) {
  const endpoint = origin + '/api/circuit';
  return async (url, options = {}) => {
    if (url !== endpoint || !['GET', 'POST'].includes(options.method ?? 'GET')) throw new ToolError('Unknown arena endpoint.');
    if (options.body !== undefined && (typeof options.body !== 'string' || Buffer.byteLength(options.body) > 16 * 1024))
      throw new ToolError('Arena request exceeds the size limit.');
    const response = await fetchImpl(endpoint, {
      ...options, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(22000),
    });
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_HTTP_BYTES) {
      await response.body?.cancel();
      if (!response.ok) throw Object.assign(new Error(), { status: response.status });
      throw new ToolError('Arena response exceeds the size limit.');
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > MAX_HTTP_BYTES) throw new ToolError('Arena response exceeds the size limit.');
      chunks.push(chunk);
    }
    return new Response(Buffer.concat(chunks, bytes), { status: response.status });
  };
}

export function createToolCaller(origin, env) {
  const file = env.FELT_KEY_FILE;
  const passphrase = env.FELT_KEY_PASSPHRASE;
  let client;
  const signed = (command, data) => {
    client ??= circuitClient(ownerKey(file, passphrase), origin);
    return client(command, data);
  };
  async function run(name, data) {
    switch (name) {
      case 'felt_strategy_presets': return { presets: PRESETS };
      case 'felt_strategy_validate': return { strategy: data.strategy };
      case 'felt_lobby': return (await fetch(origin + '/api/circuit')).json();
      case 'felt_profile_get': return signed('agent-get', {});
      case 'felt_profile_save': return signed('agent-save', data);
      case 'felt_join': return signed('join', data);
      case 'felt_view': return signed('view', data);
      case 'felt_act': {
        const wager = data.move === 'bet' || data.move === 'raise';
        if (wager !== (data.amount != null)) throw new ToolError('Only bet and raise take an amount. Both require it.');
        return signed('act', { ...data, amount: data.amount ?? null });
      }
      case 'felt_pause': return signed('control', { event: data.event, strategy: null });
      case 'felt_activate': return signed('control', data);
    }
    throw new ToolError('Unknown tool.');
  }
  return async (definition, args) => {
    try {
      const value = await run(definition.name, validatedArgs(definition.inputSchema, args));
      if (!isObject(value)) throw new ToolError('Arena returned an invalid response.');
      return { content: [{ type: 'text', text: JSON.stringify(value) }] };
    } catch (error) {
      // Never relay arbitrary HTTP text, a parser excerpt, the PEM path or an exception stack.
      let text = 'Arena request failed. Check the owner profile or seat before repeating a write.';
      if (error instanceof ToolError) text = error.message;
      else if (error?.status === 409) text = 'Arena conflict (409). Read the latest profile or seat before retrying.';
      else if (Number.isInteger(error?.status)) text = `Arena rejected the request (HTTP ${error.status}).`;
      return { isError: true, content: [{ type: 'text', text }] };
    }
  };
}
