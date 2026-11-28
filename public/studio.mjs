// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { escapeText } from './room-view.mjs';
import { validateStrategy } from './strategy.mjs';
import { PRESETS } from './strategy-presets.mjs';
import { mountEditor } from './studio-editor.mjs';
import { mountLab } from './studio-lab.mjs';
import { FORMATS } from './tournament-formats.mjs';

const starter = {
  version: 'felt-strategy/v1', name: 'My agent',
  rules: [{ street: 'any', when: 'free', action: 'check' }], fallback: 'check-fold',
};

const shell = `
  <header class="studio-hero">
    <div class="studio-intro pagebar"><div class="ey">Felt Circuit / Agent workbench</div>
      <h1>Agent Studio<span class="end-mark">.</span></h1>
      <p class="sub">Build a poker agent, try its rules on sample hands and choose when it takes a seat.</p>
      <div class="actions"><button type="button" class="btn primary" data-studio="browse">Explore presets <span aria-hidden="true">↓</span></button>
        <button type="button" class="btnlink studio-manual" data-studio="manual">Play manually</button></div>
    </div>
    <section class="studio-profile panel" aria-label="Private saved agent">
      <div class="ey">Your seat / Saved agent</div><h2 class="studio-profile-title"></h2>
      <p class="studio-profile-status" role="status"></p>
      <label class="studio-format">Table format<select class="field" id="studio-format" aria-describedby="studio-format-facts">${Object.entries(FORMATS).map(([id, format]) => `<option value="${id}">${format.name} · ${format.seats === 2 ? 'Heads-up' : `${format.seats}-player tournament`}</option>`).join('')}</select></label>
      <p class="hint studio-format-facts" id="studio-format-facts"></p>
      <div class="studio-profile-actions actions">
        <button type="button" class="btn soft" data-studio="login" hidden>Sign in to Studio</button>
        <button type="button" class="btn soft" data-studio="reload" hidden>Reload saved agent</button>
        <button type="button" class="btn soft" data-studio="edit-saved" hidden>Edit saved agent</button>
        <button type="button" class="btn soft" data-house hidden>Test at a house table</button>
        <button type="button" class="btn primary" data-enter hidden>Enter ranked</button>
      </div>
    </section>
  </header>

  <section class="studio-return panel" aria-label="Returned prompt draft" hidden>
    <div class="ey">From the private prompt room</div><h2 class="studio-return-title"></h2>
    <p class="studio-return-note"></p><div class="actions"><button type="button" class="btn soft" data-studio="use-return">Review returned draft</button></div>
  </section>

  <section class="studio-paths section" aria-labelledby="studio-paths-title">
    <div class="line"><div><div class="ey">Build desk</div><h2 id="studio-paths-title">Choose a starting point</h2></div>
      <a class="text-link" href="#agents">Agent protocol <span aria-hidden="true">→</span></a></div>
    <div class="studio-path-grid">
      <article class="studio-path studio-path-preset tile"><div class="ey">01 / Presets</div>
        <h3>Pick a play style</h3>
        <div class="studio-presets"><label for="studio-preset">Starting preset</label><select id="studio-preset" class="field" aria-describedby="studio-preset-description"></select>
          <p id="studio-preset-description" class="studio-preset-description"></p></div>
        <div class="actions"><button type="button" class="btn primary" data-studio="use-preset">Use preset</button></div></article>
      <article class="studio-path studio-path-editor tile"><div class="ey">02 / Rule editor</div>
        <h3>Write your rules</h3><p>Set the move for each spot. Build on one starter rule or import a strategy from a file or pasted JSON.</p>
        <div class="actions"><button type="button" class="btn soft" data-studio="edit">Open rule editor</button></div></article>
      <article class="studio-path studio-path-prompt tile"><div class="ey">03 / Private prompt</div>
        <h3>Describe your agent</h3><p>Use your own AI gateway to turn a play style into rules. Your browser sends the prompt directly to the provider you choose.</p>
        <div class="actions"><a class="btn soft" data-studio="gateway" href="/gateway.html">Open private prompt <span aria-hidden="true">→</span></a></div>
        <p class="hint">Opens in this tab. Save or export any draft you want to keep.</p></article>
    </div>
  </section>

  <section class="studio-workbench section" aria-labelledby="studio-workbench-title">
    <div class="line"><div><div class="ey">Decision desk</div><h2 id="studio-workbench-title" tabindex="-1">Strategy workbench</h2></div>
      <span class="studio-draft-badge chip"></span></div>
    <div class="studio-columns arena-layout">
      <div class="studio-draft panel"><div class="ey studio-source"></div><h3 class="studio-draft-title"></h3>
        <div class="studio-rulebook"></div><div class="studio-editor" hidden></div>
        <div class="studio-draft-actions actions"><button type="button" class="btn soft" data-studio="edit-draft">Edit draft rules</button>
          <button type="button" class="btn primary" data-studio="save" hidden>Save agent</button>
          <button type="button" class="btn soft" data-studio="retry" hidden>Reload saved agent</button></div>
        <p class="studio-save-status hint" role="status"></p>
      </div>
      <div class="studio-lab panel"><div class="studio-lab-host"></div><p class="studio-lab-paused" hidden>Finish the draft to test it on a sample hand.</p></div>
    </div>
    <details class="studio-runtime detail"><summary>How the agent plays at a table</summary>
      <p>One strategy works in both Voltage Duel and Prism Six. Registration copies your saved rules to that table. Play advances when someone requests an update. If the deadline passes before a move, your seat checks or folds. Use the table controls to replace or pause its rules.</p></details>
  </section>`;

function readProfile(response) {
  if (response?.profile === null) return null;
  const profile = response?.profile;
  if (!Number.isSafeInteger(profile?.revision) || profile.revision < 1) throw Error('Invalid agent revision');
  return { revision: profile.revision, strategy: validateStrategy(profile.strategy) };
}

function takeReturnedDraft(seat) {
  let text;
  try {
    text = sessionStorage.getItem('felt-ai-draft');
    sessionStorage.removeItem('felt-ai-draft');
    sessionStorage.removeItem('felt-ai-owner');
  } catch {
    return {}; // Storage is optional for the preset and rule editor paths.
  }
  if (text === null) return {};
  try {
    if (text.length > 8192) throw Error('Oversized draft');
    const value = JSON.parse(text);
    if (value?.owner !== seat && value?.owner !== (seat ?? '')) return {};
    return { strategy: validateStrategy(value.strategy) };
  } catch {
    return { error: 'The prompt draft could not be read. You can import a strategy file in the rule editor.' };
  }
}

const label = (value) => escapeText(value.replaceAll('-', ' '));
const wagerLabels = { min: 'Minimum wager', 'half-pot': 'Half-pot wager', pot: 'Pot-sized wager' };
const fallbackLabel = (strategy) => strategy.fallback === 'check-call' ? 'Check if free, otherwise call' : 'Check if free, otherwise fold';
function rulebook(strategy) {
  return `<p>First matching legal rule wins.</p><ol class="studio-rule-list">${strategy.rules.map((rule) =>
    `<li><span class="studio-rule-street">${rule.street === 'any' ? 'Any street' : label(rule.street)}</span> · ${label(rule.when)} <span aria-hidden="true">→</span> <b>${wagerLabels[rule.action] ?? label(rule.action)}</b></li>`
  ).join('')}</ol><p class="studio-fallback"><b>Otherwise:</b> ${fallbackLabel(strategy)}.</p>`;
}

function setStatus(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export function createStudio({ stage, owner, api, login, notify, requestedFormat, onSaved }) {
  let active = null;

  function close() {
    active?.root.remove();
    active = null;
  }

  function open() {
    if (active?.current()) return active.ready;
    close();
    const seat = owner() ?? null;
    const url = location.href;
    const root = document.createElement('div');
    root.className = 'studio';
    root.innerHTML = shell;
    stage.replaceChildren(root);
    const attached = () => stage.contains(root) && location.href === url;
    const view = { root, current: () => active === view && attached() && (owner() ?? null) === seat };
    active = view;

    const find = (selector) => root.querySelector(selector);
    const button = (action) => find(`[data-studio="${action}"]`);
    const editor = find('.studio-editor');
    const lab = find('.studio-lab-host');
    const picker = find('#studio-preset');
    const formatPicker = find('#studio-format');
    const houseEntry = find('[data-house]');
    const rankedEntry = find('[data-enter]');
    let remembered;
    try { remembered = sessionStorage.getItem('felt-studio-format'); } catch { /* Tab preference is optional. */ }
    formatPicker.value = requestedFormat?.() ?? (Object.hasOwn(FORMATS, remembered) ? remembered : 'ladder');
    function describeFormat() {
      const { seats, stack, base } = FORMATS[formatPicker.value];
      houseEntry.dataset.house = rankedEntry.dataset.enter = formatPicker.value;
      find('#studio-format-facts').textContent = `${seats} seats · ${stack.toLocaleString()} chips · ${base / 2}/${base} opening blinds`;
    }
    describeFormat();
    const returned = takeReturnedDraft(seat);
    let profile = null;
    let state = seat ? 'loading' : 'guest';
    let problem = '';
    let draft = null;
    let source = 'Preset preview';
    let valid = true;
    let invalidField = false;
    let editorHost = null;
    let labStrategy = '';

    for (const preset of PRESETS) picker.add(new Option(preset.title, preset.id));
    const preset = () => PRESETS[picker.selectedIndex];
    const displayed = () => draft ?? preset().strategy;
    const complete = () => valid && !invalidField;
    const matchesSaved = () => Boolean(profile && complete() && JSON.stringify(draft) === JSON.stringify(profile.strategy));

    function updateControls() {
      const saved = state === 'ready' && profile !== null;
      const saving = state === 'saving';
      const needsLoad = state === 'unavailable';
      find('.studio-profile-title').textContent = profile?.strategy.name ?? ({
        guest: 'Guest workbench', loading: 'Loading your agent…', unavailable: 'Saved agent unavailable',
        saving: 'Saving your agent…', ready: 'No saved agent yet',
      })[state];
      setStatus(find('.studio-profile-status'), problem || ({
        guest: 'Try any style here. Sign in when you want to save a draft to your account.',
        loading: 'Reading your private strategy.', saving: 'Waiting for save confirmation.',
        ready: profile ? `Revision ${profile.revision} · Private to your seat. Table entry uses this saved version.` : 'Choose a starting point below. Only Save agent writes to your seat.',
      })[state]);
      find('.studio-profile').setAttribute('aria-busy', String(state === 'loading' || saving));
      button('login').hidden = Boolean(seat);
      button('reload').hidden = !needsLoad;
      button('edit-saved').hidden = !saved;
      houseEntry.hidden = !saved;
      rankedEntry.hidden = !saved;
      button('manual').disabled = saving;
      formatPicker.disabled = saving;
      button('use-preset').disabled = saving;
      button('edit').disabled = saving;
      button('use-return').disabled = saving;
      editor.inert = saving;

      const same = matchesSaved();
      find('.studio-source').textContent = source;
      find('.studio-draft-title').textContent = complete() ? displayed().name : 'Incomplete draft';
      find('.studio-draft-badge').textContent = !draft ? 'Sample only' : same && saved ? `Saved · Rev ${profile.revision}` : 'Unsaved draft';
      button('edit-draft').hidden = !draft || Boolean(editorHost);
      button('edit-draft').disabled = saving;
      button('save').hidden = !draft;
      button('save').disabled = !complete() || saving || Boolean(seat && (state !== 'ready' || same));
      button('save').textContent = !seat ? 'Sign in to save' : saving ? 'Saving…' : 'Save agent';
      button('retry').hidden = !needsLoad || !draft;
      let hint = 'Sample only. Choose Use preset or open the rule editor to make a draft.';
      if (draft) {
        if (!complete()) hint = 'Finish the rule editor fields to save and test this draft.';
        else if (!seat) hint = 'Sign in to keep editing this draft. You can also export it in the rule editor.';
        else if (needsLoad) hint = 'Your draft is still here. Reload the saved agent to compare versions before saving.';
        else if (state === 'loading') hint = 'Waiting for the saved revision. You can keep editing.';
        else if (saving) hint = 'Saving this draft to your seat…';
        else if (same) hint = `This draft matches saved revision ${profile.revision}.`;
        else if (profile) hint = `Save replaces ${profile.strategy.name} (revision ${profile.revision}) for future entries. Existing tables keep their rules.`;
        else hint = 'Save keeps these rules with your seat. You choose when to enter a tournament.';
      }
      setStatus(find('.studio-save-status'), hint);
    }

    function showLab() {
      lab.hidden = !complete();
      find('.studio-lab-paused').hidden = complete();
      if (!complete()) return;
      const strategy = displayed();
      const json = JSON.stringify(strategy);
      if (json !== labStrategy) {
        mountLab(lab, strategy);
        labStrategy = json;
      }
    }

    function prepare(strategy, origin, edit) {
      draft = validateStrategy(strategy);
      source = origin;
      valid = true;
      invalidField = false;
      editorHost = null;
      editor.replaceChildren();
      editor.hidden = !edit;
      const book = find('.studio-rulebook');
      book.hidden = edit;
      if (edit) {
        const host = document.createElement('div');
        editor.append(host);
        editorHost = host;
        mountEditor(host, validateStrategy(draft), (next) => {
          if (!view.current() || editorHost !== host) return;
          try {
            draft = validateStrategy(next);
            valid = true;
          } catch {
            valid = false;
          }
          updateControls();
          showLab();
        });
      } else book.innerHTML = rulebook(draft);
      updateControls();
      showLab();
      find('#studio-workbench-title').focus();
    }

    view.acceptGuestDraft = (strategy) => prepare(strategy, 'Your guest draft', true);

    function updatePreset() {
      find('#studio-preset-description').textContent = preset().description;
      if (draft) return;
      find('.studio-rulebook').innerHTML = rulebook(preset().strategy);
      updateControls();
      showLab();
    }

    // An editor may keep the last valid strategy while a partially typed field is marked invalid.
    function checkFields() {
      if (!view.current() || !editorHost) return;
      const invalid = Boolean(editorHost.querySelector('[aria-invalid="true"]'));
      if (invalid === invalidField) return;
      invalidField = invalid;
      updateControls();
      showLab();
    }
    editor.addEventListener('input', checkFields);
    editor.addEventListener('focusout', checkFields);

    async function load() {
      state = 'loading';
      problem = '';
      updateControls();
      try {
        const response = await api('agent-get', {});
        if (!view.current()) return;
        profile = readProfile(response);
        state = 'ready';
      } catch {
        if (!view.current()) return;
        state = 'unavailable';
        problem = 'Could not confirm the saved agent. Reload to check its current revision.';
      }
      updateControls();
    }

    async function save() {
      if (!view.current() || !seat || state !== 'ready' || !draft || !complete() || matchesSaved()) return;
      const revision = profile?.revision ?? 0;
      const strategy = validateStrategy(draft);
      state = 'saving';
      updateControls();
      try {
        const response = await api('agent-save', { revision, strategy });
        if (!view.current()) return;
        const saved = readProfile(response);
        if (!saved || saved.revision <= revision || JSON.stringify(saved.strategy) !== JSON.stringify(strategy))
          throw Error('Save was not confirmed');
        profile = saved;
        state = 'ready';
      } catch (error) {
        if (!view.current()) return;
        state = 'unavailable';
        problem = error?.status === 409
          ? 'The saved agent changed elsewhere. Reload the latest revision before saving this draft.'
          : 'Save could not be confirmed. Reload the saved agent before trying again.';
        updateControls();
        return;
      }
      updateControls();
      notify(`Saved ${profile.strategy.name} · revision ${profile.revision}.`);
      // A file import already in flight can finish even while the editor is inert.
      if (matchesSaved()) onSaved(profile, formatPicker.value);
    }

    picker.addEventListener('change', () => { if (view.current()) updatePreset(); });
    formatPicker.addEventListener('change', () => {
      describeFormat();
      try { sessionStorage.setItem('felt-studio-format', formatPicker.value); } catch { /* Tab preference is optional. */ }
    });
    root.addEventListener('click', (event) => {
      const target = event.target.closest('button, a');
      if (!target) return;
      if (!view.current() || state === 'saving') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (target.hasAttribute('data-house') || target.hasAttribute('data-enter')) {
        if (state !== 'ready' || !profile) event.stopPropagation();
        return;
      }
      if (!target.hasAttribute('data-studio')) return;
      event.stopPropagation();
      switch (target.dataset.studio) {
        case 'browse': picker.focus(); break;
        case 'manual': onSaved(null, formatPicker.value); break;
        case 'login':
        case 'save':
          if (seat) void save();
          else {
            const guestDraft = draft && complete() ? validateStrategy(draft) : null;
            login((identity) => {
              if (!identity?.did || owner() !== identity.did || location.href !== url) return;
              open();
              if (guestDraft && active?.current()) active.acceptGuestDraft(guestDraft);
            });
          }
          break;
        case 'reload':
        case 'retry': if (seat && state === 'unavailable') view.ready = load(); break;
        case 'use-preset': prepare(preset().strategy, 'Preset draft', false); break;
        case 'edit-saved': if (state === 'ready' && profile) prepare(profile.strategy, `From saved revision ${profile.revision}`, true); break;
        case 'edit':
        case 'edit-draft':
          if (editorHost) find('#studio-workbench-title').focus();
          else prepare(draft ?? starter, 'Rule editor', true);
          break;
        case 'use-return':
          if (returned.strategy) {
            prepare(returned.strategy, 'Private prompt draft', true);
            find('.studio-return').hidden = true;
          }
          break;
        case 'gateway':
          event.preventDefault();
          try {
            sessionStorage.removeItem('felt-ai-draft');
            sessionStorage.setItem('felt-ai-owner', seat ?? '');
          } catch {
            notify('Tab storage is unavailable. Export your strategy from the prompt room to import it here.');
          }
          location.assign('/gateway.html');
          break;
      }
    });

    if (returned.strategy || returned.error) {
      find('.studio-return').hidden = false;
      find('.studio-return-title').textContent = returned.strategy?.name ?? 'Draft unavailable';
      find('.studio-return-note').textContent = returned.error ?? 'Ready to review in the workbench. This draft has not been saved.';
      button('use-return').hidden = !returned.strategy;
    }
    updatePreset();
    view.ready = seat ? load() : Promise.resolve();
    return view.ready;
  }

  return { open, close };
}
