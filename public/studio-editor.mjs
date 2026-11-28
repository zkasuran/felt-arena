// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { ACTIONS, CONDITIONS, STREETS, parseStrategy, validateStrategy } from './strategy.mjs';

const importLimit = 8192;
const ruleLimit = 16;
const encoder = new TextEncoder();
const labels = {
  any: 'Any street', preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River',
  always: 'Always', premium: 'Premium starting hand', 'pocket-pair': 'Pocket pair', suited: 'Suited cards',
  connected: 'Connected cards', 'made-pair': 'Made pair', 'flush-draw': 'Flush draw', free: 'Free to check',
  cheap: 'Call costs at most 2 BB', 'short-stack': 'Stack of 10 BB or less',
  fold: 'Fold', check: 'Check', call: 'Call', min: 'Minimum bet or raise', 'half-pot': 'Half pot',
  pot: 'Full pot', 'all-in': 'All in',
  'check-fold': 'Check if free, otherwise fold', 'check-call': 'Check if free, otherwise call',
};
let editorCount = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function field(caption, control) {
  const label = element('label', 'studio-field', caption);
  control.className = 'field';
  label.append(control);
  return label;
}

function select(options, selected) {
  const control = element('select');
  for (const value of options) control.add(new Option(labels[value], value));
  control.value = selected;
  return control;
}

function button(text, action) {
  const control = element('button', 'btn soft', text);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function status() {
  const node = element('div', 'hint studio-editor-status');
  node.setAttribute('role', 'status');
  return node;
}

export function mountEditor(root, strategy, onChange) {
  let current = validateStrategy(strategy);
  let revision = 0;
  const editor = element('div', 'studio-editor-form stack');
  const name = element('input');
  name.type = 'text';
  name.required = true;
  name.autocomplete = 'off';
  name.value = current.name;
  const nameNote = status();
  nameNote.id = `studio-name-note-${++editorCount}`;
  name.setAttribute('aria-describedby', nameNote.id);
  const rules = element('div', 'studio-rule-rows stack');
  const ruleNote = status();
  const fallback = select(['check-fold', 'check-call'], current.fallback);
  const file = element('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  const paste = element('textarea');
  paste.rows = 3;
  paste.spellcheck = false;
  const transferNote = status();
  const manualCopy = element('textarea');
  manualCopy.rows = 3;
  manualCopy.readOnly = true;
  const manualCopyField = field('Select and copy the JSON', manualCopy);
  manualCopyField.hidden = true;

  // A later edit, import or remount wins over an earlier asynchronous file read.
  function beginEdit() {
    revision++;
    transferNote.textContent = '';
    manualCopyField.hidden = true;
    return revision;
  }

  function stillCurrent(ticket) {
    return revision === ticket && editor.isConnected && editor.parentNode === root && !editor.closest('[inert]');
  }

  function publish(validated) {
    current = validated;
    onChange(structuredClone(current));
  }

  function edit(changes, note) {
    beginEdit();
    let next;
    try {
      next = validateStrategy({ ...current, ...changes });
    } catch (error) {
      note.textContent = error.message;
      return false;
    }
    note.textContent = '';
    publish(next);
    return true;
  }

  name.addEventListener('input', () => {
    const valid = edit({ name: name.value }, nameNote);
    if (valid) name.removeAttribute('aria-invalid');
    else name.setAttribute('aria-invalid', 'true');
  });
  name.addEventListener('blur', () => {
    if (!name.hasAttribute('aria-invalid')) return;
    name.value = current.name;
    name.removeAttribute('aria-invalid');
    nameNote.textContent = `Kept the last valid name: ${current.name}.`;
  });

  function focusRule(index, controlName) {
    const controls = rules.children[index].elements;
    const preferred = controls.namedItem(controlName);
    (preferred && !preferred.disabled ? preferred : controls.namedItem('street')).focus();
  }

  function changeOrder(nextRules, focusIndex, preferredControl, message) {
    if (!edit({ rules: nextRules }, ruleNote)) return;
    drawRules();
    focusRule(focusIndex, preferredControl);
    ruleNote.textContent = message;
  }

  const add = button('Add rule', () => {
    const nextRules = [...current.rules, { street: 'any', when: 'free', action: 'check' }];
    changeOrder(nextRules, nextRules.length - 1, 'street', `Added rule ${nextRules.length}.`);
  });

  function ruleRow(rule, index) {
    const number = index + 1;
    const row = element('fieldset', 'panel studio-rule');
    const fields = element('div', 'flex studio-rule-fields');
    for (const [key, caption, options] of [['street', 'Street', STREETS], ['when', 'Condition', CONDITIONS], ['action', 'Action', ACTIONS]]) {
      const control = select(options, rule[key]);
      control.name = key;
      control.addEventListener('change', () => {
        const nextRules = current.rules.slice();
        nextRules[index] = { ...nextRules[index], [key]: control.value };
        if (!edit({ rules: nextRules }, ruleNote)) control.value = current.rules[index][key];
      });
      fields.append(field(caption, control));
    }

    const tools = element('div', 'flex studio-rule-actions');
    for (const [direction, offset] of [['up', -1], ['down', 1]]) {
      const target = index + offset;
      const move = button(`Move ${direction}`, () => {
        const nextRules = current.rules.slice();
        const [moved] = nextRules.splice(index, 1);
        nextRules.splice(target, 0, moved);
        changeOrder(nextRules, target, direction, `Moved rule ${number} to position ${target + 1}.`);
      });
      move.name = direction;
      move.disabled = target < 0 || target >= current.rules.length;
      move.setAttribute('aria-label', `Move rule ${number} ${direction}`);
      tools.append(move);
    }
    const remove = button('Remove', () => {
      const nextRules = current.rules.filter((_, position) => position !== index);
      changeOrder(nextRules, Math.min(index, nextRules.length - 1), 'remove', `Removed rule ${number}.`);
    });
    remove.name = 'remove';
    remove.disabled = current.rules.length === 1;
    remove.setAttribute('aria-label', `Remove rule ${number}`);
    tools.append(remove);
    row.append(element('legend', '', `Rule ${number}`), fields, tools);
    return row;
  }

  function drawRules() {
    rules.replaceChildren(...current.rules.map(ruleRow));
    add.disabled = current.rules.length >= ruleLimit;
  }

  fallback.addEventListener('change', () => {
    if (!edit({ fallback: fallback.value }, ruleNote)) fallback.value = current.fallback;
  });

  function importText(text) {
    let next;
    try {
      next = parseStrategy(text);
    } catch (error) {
      transferNote.textContent = `Draft unchanged. ${error.message}`;
      return;
    }
    publish(next);
    name.value = current.name;
    name.removeAttribute('aria-invalid');
    nameNote.textContent = '';
    fallback.value = current.fallback;
    ruleNote.textContent = '';
    // Reading a file can finish after the user has tabbed into a rule.
    const focused = document.activeElement;
    const position = [...rules.children].indexOf(focused?.closest('fieldset'));
    drawRules();
    if (position >= 0) focusRule(Math.min(position, current.rules.length - 1), focused.name);
    transferNote.textContent = `Imported ${current.name} into the draft.`;
  }

  file.addEventListener('change', async () => {
    const ticket = beginEdit();
    const selected = file.files[0];
    file.value = ''; // Allow selecting the same file again after correcting it.
    if (!selected) return;
    if (selected.size > importLimit) {
      transferNote.textContent = `Draft unchanged. Import exceeds ${importLimit} UTF-8 bytes.`;
      return;
    }
    transferNote.textContent = 'Reading the strategy file…';
    let text;
    try {
      const bytes = await selected.arrayBuffer();
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      if (stillCurrent(ticket)) transferNote.textContent = 'Draft unchanged. Choose a readable UTF-8 JSON file.';
      return;
    }
    if (stillCurrent(ticket)) importText(text);
  });

  // Reject a large paste rather than silently clipping it into a different, possibly valid document.
  paste.addEventListener('paste', (event) => {
    const inserted = event.clipboardData?.getData('text/plain');
    if (inserted === undefined) return;
    const kept = paste.value;
    const length = kept.length - (paste.selectionEnd - paste.selectionStart) + inserted.length;
    if (length <= importLimit) {
      const candidate = kept.slice(0, paste.selectionStart) + inserted + kept.slice(paste.selectionEnd);
      if (encoder.encode(candidate).byteLength <= importLimit) return;
    }
    event.preventDefault();
    beginEdit();
    importPaste.disabled = true;
    transferNote.textContent = `Paste rejected. Edit or paste JSON within ${importLimit} UTF-8 bytes to import.`;
  });
  paste.addEventListener('input', () => {
    beginEdit();
    importPaste.disabled = false;
  });
  const importPaste = button('Import pasted JSON', () => {
    beginEdit();
    importText(paste.value);
  });

  const copy = button('Copy JSON', async () => {
    const ticket = beginEdit();
    const json = JSON.stringify(current);
    try {
      await navigator.clipboard.writeText(json);
      if (stillCurrent(ticket)) transferNote.textContent = 'Copied the draft as JSON.';
    } catch {
      if (!stillCurrent(ticket)) return;
      manualCopy.value = json;
      manualCopyField.hidden = false;
      transferNote.textContent = 'Clipboard unavailable. Copy the JSON from the text box.';
      if (document.activeElement === copy) {
        manualCopy.focus();
        manualCopy.select();
      }
    }
  });
  const download = button('Download JSON', () => {
    const blob = new Blob([JSON.stringify(current)], { type: 'application/json;charset=utf-8' });
    const link = element('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = 'felt-strategy.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const transfer = element('details', 'studio-transfer detail');
  const transferBody = element('div', 'stack');
  const exportActions = element('div', 'flex');
  exportActions.append(copy, download);
  transferBody.append(element('p', 'hint', 'An import replaces this draft. Use UTF-8 JSON up to 8192 bytes.'),
    field('Import a JSON file', file), field('Paste strategy JSON', paste), importPaste,
    exportActions, manualCopyField, transferNote);
  transfer.append(element('summary', '', 'Import or export JSON'), transferBody);
  const external = element('p', 'hint', 'Run custom strategy code in your own process and send moves over signed HTTP. ');
  const guide = element('a', '', 'Get the agent CLI and HTTP guide');
  guide.href = '#agents';
  external.append(guide, '.');

  drawRules();
  editor.append(field('Strategy name', name), nameNote,
    element('p', 'hint', 'Rules run from top to bottom. The first matching rule with a legal move wins. Use 1 to 16 rules.'),
    rules, add, ruleNote, field('Fallback when no rule plays', fallback), transfer, external);
  root.replaceChildren(editor);
}
