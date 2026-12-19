// Settings prototype renderer. Plain DOM + template strings; mirrors the production ModuleShell/ModuleTabs contract.
// Globals: INJECTED (build.ts), SPUR_TABS, GENERAL_INFO, NOUN_STATUSES, DECISION_RELIABILITY,
// EFFECTIVE_CONFIG_ROWS, AGENTS_SUMMARY, WORKFLOWS_SUMMARY (data.js).

const esc = (v) =>
    String(v ?? '').replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
const $ = (sel, root = document) => root.querySelector(sel);

const TONE = { success: 'badge-success', warning: 'badge-warning', error: 'badge-error', info: 'badge-info' };
const STATE_TONE = { ready: 'success', degraded: 'warning', missing: 'error', unknown: 'info' };
// Literal class strings so the Tailwind build scan can see them.
const TEXT_TONE = {
    success: 'text-spur-success',
    warning: 'text-spur-warning',
    error: 'text-spur-error',
    info: 'text-spur-info',
};
const BORDER_TONE = {
    success: 'border-spur-success/50',
    warning: 'border-spur-warning/50',
    error: 'border-spur-error/50',
    info: 'border-spur-info/50',
};
const DEP_TONE = { ready: 'success', outdated: 'warning', missing: 'error' };
const badge = (text, tone, extra = '') =>
    `<span class="badge badge-sm ${TONE[tone] ?? 'badge-ghost'} ${extra}">${esc(text)}</span>`;

// ---------- decisions derived from injected catalogs ----------
const DECISIONS = INJECTED.decisionFiles.flatMap((f) =>
    f.decisions.map((d) => ({
        ...d,
        file: f.file,
        path: f.path,
        layer: f.layer,
        minConfidence: f.defaults?.minConfidence ?? null,
    })),
);
{
    const card = NOUN_STATUSES.find((n) => n.noun === 'decision');
    card.summary = `${INJECTED.decisionFiles.length} catalog files resolved (shared layer); ${DECISIONS.length} decisions ready.`;
    card.metrics[0] = {
        label: 'Catalog Files',
        value: `${INJECTED.decisionFiles.length} shared · 0 overrides`,
        tone: 'info',
    };
    card.metrics[1] = { label: 'Decisions', value: `${DECISIONS.length} registered` };
    card.details.layers = { project: 0, registered: 0, shared: INJECTED.decisionFiles.length };
}

// ---------- shared UI helpers ----------
function toast(msg, tone = 'info') {
    const el = document.createElement('div');
    el.className = `alert ${{ success: 'alert-success', warning: 'alert-warning' }[tone] ?? 'alert-info'} text-sm py-2 px-3 pointer-events-auto`;
    el.textContent = msg;
    $('#toast-root').append(el);
    setTimeout(() => el.remove(), 2200);
}

async function copy(text) {
    try {
        await navigator.clipboard.writeText(text);
        toast('Copied to clipboard', 'success');
    } catch {
        toast('Clipboard unavailable in this context', 'warning');
    }
}

function highlightYaml(src) {
    return src
        .split('\n')
        .map((line) => {
            const e = esc(line);
            const hash = e.search(/(^|\s)#/);
            const [code, comment] = hash >= 0 ? [e.slice(0, hash), e.slice(hash)] : [e, ''];
            const body = code
                .replace(/^(\s*-?\s*)([\w.$-]+)(:)/, '$1<span class="yaml-key">$2</span>$3')
                .replace(/\$\{[^}]+\}/g, (m) => `<span class="yaml-var">${m}</span>`)
                .replace(/(:\s+)(-?\d+(?:\.\d+)?)\s*$/, '$1<span class="yaml-num">$2</span>')
                .replace(/(&quot;.*?&quot;|&#39;.*?&#39;)/g, '<span class="yaml-str">$1</span>');
            return body + (comment ? `<span class="yaml-comment">${comment}</span>` : '');
        })
        .join('\n');
}

function inspect({ title, badgeText = '', subtitle = '', text, yaml = false }) {
    $('#modal-title').textContent = title;
    $('#modal-badge').textContent = badgeText;
    $('#modal-subtitle').textContent = subtitle;
    $('#modal-body').innerHTML = yaml ? highlightYaml(text) : esc(text);
    $('#modal-copy-btn').onclick = () => copy(text);
    $('#inspect-modal').showModal();
}

const section = (title, desc, body, actions = '') => `
  <section class="rounded-xl border border-spur-border bg-spur-surface">
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-spur-border px-4 py-3">
      <div><h2 class="text-sm font-semibold">${esc(title)}</h2>${desc ? `<p class="text-xs text-spur-text-muted">${esc(desc)}</p>` : ''}</div>
      ${actions}
    </header>
    <div class="p-4">${body}</div>
  </section>`;

// ---------- tab: General ----------
const generalState = { envFilter: '', showUnset: true };

function renderGeneral() {
    const runtime = GENERAL_INFO.runtime
        .map(
            (r) => `<div class="rounded-lg border border-spur-border bg-spur-surface-2 px-3 py-2">
        <dt class="text-xs text-spur-text-muted">${esc(r.label)}</dt>
        <dd class="text-sm ${r.mono ? 'mono-code' : ''} truncate" title="${esc(r.value)}">${esc(r.value)}</dd></div>`,
        )
        .join('');

    const deps = GENERAL_INFO.dependencies
        .map(
            (d) => `<tr>
        <td class="mono-code font-medium">${esc(d.name)}</td>
        <td>${badge(d.role, d.role === 'required' ? 'info' : '', 'badge-outline')}</td>
        <td>${badge(d.status, DEP_TONE[d.status])}</td>
        <td class="mono-code">${esc(d.version)}</td>
        <td class="mono-code text-spur-text-muted">≥ ${esc(d.minVersion)}</td>
        <td class="mono-code text-xs text-spur-text-muted truncate max-w-[16rem]" title="${esc(d.path)}">${esc(d.path)}</td>
        <td>${d.status === 'ready' ? '' : `<button class="btn btn-xs btn-ghost border border-spur-border" data-copy="${esc(d.hint)}">Copy fix</button>`}</td>
      </tr>`,
        )
        .join('');

    const q = generalState.envFilter.toLowerCase();
    const rows = GENERAL_INFO.envVars.filter(
        (v) =>
            (generalState.showUnset || v.set) && (!q || `${v.name} ${v.desc} ${v.category}`.toLowerCase().includes(q)),
    );
    const groups = [...new Set(rows.map((v) => v.category))];
    const env = groups
        .map(
            (g) =>
                `<tr><th colspan="5" class="bg-spur-surface-2 text-xs uppercase tracking-wide text-spur-text-muted">${esc(g)}</th></tr>${rows
                    .filter((v) => v.category === g)
                    .map(
                        (v) => `<tr>
            <td class="mono-code">${esc(v.name)}${v.secret ? ` ${badge('secret', 'warning', 'badge-outline')}` : ''}</td>
            <td>${v.set ? badge('set', 'success') : badge('unset', '')}</td>
            <td class="mono-code ${v.secret ? 'italic text-spur-text-muted' : ''}">${esc(v.value)}</td>
            <td class="mono-code text-xs text-spur-text-muted">${esc(v.origin)} · default ${esc(v.defaultVal)}</td>
            <td class="text-xs text-spur-text-muted">${esc(v.desc)}</td></tr>`,
                    )
                    .join('')}`,
        )
        .join('');

    return `<div class="flex flex-col gap-4">
    ${section('Runtime', 'Installation, entrypoint and project paths (spur self status · installation block)', `<dl class="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">${runtime}</dl>`)}
    ${section(
        'External dependencies',
        'Detected binaries, minimum versions and fix hints',
        `<div class="overflow-x-auto"><table class="table table-sm"><thead><tr><th>Binary</th><th>Role</th><th>Status</th><th>Version</th><th>Minimum</th><th>Path</th><th></th></tr></thead><tbody>${deps}</tbody></table></div>`,
    )}
    ${section(
        'Environment variables',
        'Spur-recognised variables. Secret values are never sent to the browser — only presence and length.',
        `<div class="overflow-x-auto"><table class="table table-sm"><thead><tr><th>Name</th><th>State</th><th>Value</th><th>Origin</th><th>Purpose</th></tr></thead><tbody>${env || '<tr><td colspan="5" class="text-center text-spur-text-muted">No variables match.</td></tr>'}</tbody></table></div>`,
        `<div class="flex items-center gap-3">
         <input id="env-filter" type="search" placeholder="Filter variables" class="input input-sm input-bordered w-48" value="${esc(generalState.envFilter)}" aria-label="Filter environment variables" />
         <label class="label cursor-pointer gap-2 text-xs"><input id="env-unset" type="checkbox" class="toggle toggle-xs" ${generalState.showUnset ? 'checked' : ''} />Show unset</label>
       </div>`,
    )}
  </div>`;
}

function bindGeneral(panel) {
    const f = $('#env-filter', panel);
    f?.addEventListener('input', () => {
        generalState.envFilter = f.value;
        rerender();
        const again = $('#env-filter');
        again.focus();
        again.setSelectionRange(again.value.length, again.value.length);
    });
    $('#env-unset', panel)?.addEventListener('change', (e) => {
        generalState.showUnset = e.target.checked;
        rerender();
    });
}

// ---------- tab: Status ----------
const statusState = { filter: 'all' };
const needsAttention = (n) => n.state !== 'ready';

function renderStatus() {
    const counts = { ready: 0, degraded: 0, missing: 0 };
    for (const n of NOUN_STATUSES) counts[n.state] = (counts[n.state] ?? 0) + 1;
    const shown = NOUN_STATUSES.filter(
        (n) => statusState.filter === 'all' || (statusState.filter === 'attention' ? needsAttention(n) : n.proposed),
    );
    const filterBtn = (id, label) =>
        `<button class="btn btn-xs ${statusState.filter === id ? 'btn-primary' : 'btn-ghost border border-spur-border'}" data-status-filter="${id}" aria-pressed="${statusState.filter === id}">${label}</button>`;

    const cards = shown
        .map((n, i) => {
            const tone = STATE_TONE[n.state];
            const metrics = n.metrics
                .map(
                    (m) => `<div class="rounded-md bg-spur-surface-2 px-2.5 py-1.5">
            <div class="text-[11px] text-spur-text-muted">${esc(m.label)}</div>
            <div class="text-sm ${m.mono ? 'mono-code' : ''} ${TEXT_TONE[m.tone] ?? ''}">${esc(m.value)}</div></div>`,
                )
                .join('');
            return `<article class="flex flex-col gap-3 rounded-xl border ${needsAttention(n) ? BORDER_TONE[tone] : 'border-spur-border'} bg-spur-surface p-4">
        <header class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="text-sm font-semibold">${esc(n.title)}</h3>
            <p class="mono-code text-xs text-spur-text-muted">spur ${esc(n.noun)} · ${esc(n.scope)}</p>
          </div>
          <div class="flex shrink-0 gap-1">${n.proposed ? badge('proposed', '', 'badge-outline') : ''}${badge(n.state, tone)}</div>
        </header>
        <p class="text-xs text-spur-text-muted">${esc(n.summary)}</p>
        <div class="grid grid-cols-2 gap-2">${metrics}</div>
        ${
            n.remedy
                ? `<div class="flex items-center gap-2 rounded-md border ${BORDER_TONE[tone]} bg-spur-surface-2 px-2.5 py-1.5">
                 <code class="mono-code min-w-0 flex-1 truncate text-xs">${esc(n.remedy)}</code>
                 <button class="btn btn-xs btn-ghost" data-copy="${esc(n.remedy)}" aria-label="Copy remedy command">Copy</button></div>`
                : ''
        }
        <footer class="mt-auto flex items-center justify-between gap-2 border-t border-spur-border pt-2 text-[11px] text-spur-text-muted">
          <span class="mono-code truncate" title="${esc(n.cliCommand)}">${esc(n.cliCommand)} · ${n.durationMs}ms</span>
          <span class="flex shrink-0 gap-1">
            <button class="btn btn-xs btn-ghost" data-inspect-noun="${NOUN_STATUSES.indexOf(n)}">JSON</button>
            ${n.deepLink?.startsWith('#') ? `<button class="btn btn-xs btn-ghost" data-goto="${esc(n.deepLink.slice(1))}">Open</button>` : `<span class="btn btn-xs btn-ghost btn-disabled" title="Board module ${esc(n.deepLink)}">${esc(n.deepLink)}</span>`}
          </span>
        </footer>
      </article>`;
        })
        .join('');

    return `<div class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-spur-border bg-spur-surface px-4 py-3">
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <span class="font-semibold">${NOUN_STATUSES.length} nouns</span>
        ${badge(`${counts.ready} ready`, 'success')}${badge(`${counts.degraded} degraded`, 'warning')}${badge(`${counts.missing} missing`, 'error')}
        <span class="text-xs text-spur-text-muted">One <code class="mono-code">NounStatus</code> envelope per noun, shared by CLI <code class="mono-code">--json</code> and this board.</span>
      </div>
      <div class="flex gap-1" role="group" aria-label="Filter status cards">
        ${filterBtn('all', 'All')}${filterBtn('attention', 'Needs attention')}${filterBtn('proposed', 'Proposed verbs')}
      </div>
    </div>
    <div class="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">${cards}</div>
  </div>`;
}

function bindStatus(panel) {
    panel.querySelectorAll('[data-status-filter]').forEach((b) =>
        b.addEventListener('click', () => {
            statusState.filter = b.dataset.statusFilter;
            rerender();
        }),
    );
    panel.querySelectorAll('[data-inspect-noun]').forEach((b) =>
        b.addEventListener('click', () => {
            const n = NOUN_STATUSES[Number(b.dataset.inspectNoun)];
            const envelope = {
                schemaVersion: 1,
                noun: n.noun,
                state: n.state,
                summary: n.summary,
                remedy: n.remedy ?? null,
                metrics: n.metrics,
                details: n.details,
                durationMs: n.durationMs,
            };
            inspect({
                title: `${n.title} status`,
                badgeText: n.proposed ? 'proposed' : 'existing',
                subtitle: n.cliCommand,
                text: JSON.stringify(envelope, null, 2),
            });
        }),
    );
}

// ---------- tab: Config (former General) ----------
const configState = { file: INJECTED.configFiles[0].id };

function renderConfig() {
    const file = INJECTED.configFiles.find((f) => f.id === configState.file);
    const sub = INJECTED.configFiles
        .map(
            (f) =>
                `<button role="tab" aria-selected="${f.id === file.id}" class="btn btn-sm ${f.id === file.id ? 'btn-primary' : 'btn-ghost'}" data-config-file="${f.id}">${esc(f.label)}</button>`,
        )
        .join('');
    const effective = EFFECTIVE_CONFIG_ROWS.map(
        (r) =>
            `<tr><td class="mono-code">${esc(r.key)}</td><td class="mono-code">${esc(r.value)}</td><td>${badge(r.layer, r.layer.startsWith('env') ? 'warning' : r.layer === 'project' ? 'info' : '', 'badge-outline')}</td></tr>`,
    ).join('');

    return `<div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
    ${section(
        'Layered config files',
        `${file.path} · ${file.raw.split('\n').length} lines`,
        `<pre class="mono-code max-h-[65vh] overflow-auto rounded-lg bg-spur-bg p-3 text-xs leading-relaxed">${highlightYaml(file.raw)}</pre>`,
        `<div class="flex gap-1" role="tablist" aria-label="Config file">${sub}<button class="btn btn-sm btn-ghost border border-spur-border" data-copy-config>Copy</button></div>`,
    )}
    ${section(
        'Effective values',
        'Resolved key → winning layer (default < global < project < env)',
        `<table class="table table-xs"><thead><tr><th>Key</th><th>Value</th><th>Layer</th></tr></thead><tbody>${effective}</tbody></table>`,
    )}
  </div>`;
}

function bindConfig(panel) {
    panel.querySelectorAll('[data-config-file]').forEach((b) =>
        b.addEventListener('click', () => {
            configState.file = b.dataset.configFile;
            rerender();
        }),
    );
    $('[data-copy-config]', panel)?.addEventListener('click', () =>
        copy(INJECTED.configFiles.find((f) => f.id === configState.file).raw),
    );
}

// ---------- tab: Decisions ----------
const decisionState = { selected: DECISIONS[0]?.id, query: '' };

function renderDecisions() {
    const q = decisionState.query.toLowerCase();
    const list = INJECTED.decisionFiles
        .map((f) => {
            const items = f.decisions.filter((d) => !q || `${d.id} ${d.description}`.toLowerCase().includes(q));
            if (!items.length) return '';
            return `<li class="menu-title flex-row items-center justify-between"><span class="mono-code">${esc(f.file)}</span>${badge(f.layer, '', 'badge-outline badge-xs')}</li>${items
                .map(
                    (d) =>
                        `<li><button class="${d.id === decisionState.selected ? 'menu-active' : ''}" data-decision="${esc(d.id)}"><span class="mono-code text-xs">${esc(d.id)}</span></button></li>`,
                )
                .join('')}`;
        })
        .join('');

    const d = DECISIONS.find((x) => x.id === decisionState.selected) ?? DECISIONS[0];
    const rel = DECISION_RELIABILITY[d.id];
    const params = Object.entries(d.parameters ?? {})
        .map(
            ([k, p]) =>
                `<tr><td class="mono-code">${esc(k)}</td><td class="mono-code">${esc(p.type)}</td><td class="text-xs">${esc(p.description)}</td></tr>`,
        )
        .join('');
    const criteria = Object.entries(d.criteria ?? {})
        .map(
            ([
                k,
                v,
            ]) => `<li class="flex gap-3 rounded-lg border ${k === d.fallback ? 'border-spur-warning/50' : 'border-spur-border'} bg-spur-surface-2 px-3 py-2">
        <span class="mono-code w-48 shrink-0 font-semibold">${esc(k)}</span>
        <span class="flex-1 text-xs text-spur-text-muted">${esc(v)}</span>
        ${k === d.fallback ? badge('fallback', 'warning') : ''}</li>`,
        )
        .join('');
    const stat = (label, value) =>
        `<div class="rounded-lg bg-spur-surface-2 px-3 py-2"><div class="text-[11px] text-spur-text-muted">${label}</div><div class="mono-code text-sm">${value}</div></div>`;
    const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);

    return `<div class="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
    <aside class="rounded-xl border border-spur-border bg-spur-surface p-2">
      <input id="decision-filter" type="search" class="input input-sm input-bordered mb-2 w-full" placeholder="Filter decisions" value="${esc(decisionState.query)}" aria-label="Filter decisions" />
      <ul class="menu menu-sm w-full p-0">${list || '<li class="p-2 text-xs text-spur-text-muted">No decisions match.</li>'}</ul>
    </aside>
    <div class="flex flex-col gap-4">
      ${section(
          d.id,
          `${d.path} · type ${d.type}${d.minConfidence != null ? ` · minConfidence ${d.minConfidence}` : ''}`,
          `<p class="mb-4 text-sm">${esc(d.description)}</p>
         <h3 class="mb-2 text-xs font-semibold uppercase tracking-wide text-spur-text-muted">Answers</h3>
         <ul class="mb-4 flex flex-col gap-2">${criteria}</ul>
         ${params ? `<h3 class="mb-2 text-xs font-semibold uppercase tracking-wide text-spur-text-muted">Parameters</h3><table class="table table-xs mb-4"><tbody>${params}</tbody></table>` : ''}
         ${d.instructions ? `<details class="collapse collapse-arrow border border-spur-border bg-spur-surface-2"><summary class="collapse-title text-xs font-semibold">Maker instructions</summary><pre class="collapse-content mono-code whitespace-pre-wrap text-xs text-spur-text-muted">${esc(d.instructions)}</pre></details>` : ''}`,
          `<button class="btn btn-sm btn-ghost border border-spur-border" data-raw-yaml="${esc(d.file)}">Raw YAML</button>`,
      )}
      ${section(
          'Maker reliability',
          'Illustrative — would aggregate decision.* lifecycle events (accepted vs. fallback)',
          rel
              ? `<div class="grid grid-cols-2 gap-2 md:grid-cols-4">${stat('Samples', rel.samples)}${stat('Accepted', pct(rel.acceptedRate))}${stat('Fallback', pct(rel.fallbackRate))}${stat('p50 latency', `${rel.p50Ms}ms`)}</div>`
              : '<p class="text-xs text-spur-text-muted">No recorded decisions yet.</p>',
      )}
    </div>
  </div>`;
}

function bindDecisions(panel) {
    panel.querySelectorAll('[data-decision]').forEach((b) =>
        b.addEventListener('click', () => {
            decisionState.selected = b.dataset.decision;
            rerender();
        }),
    );
    const f = $('#decision-filter', panel);
    f?.addEventListener('input', () => {
        decisionState.query = f.value;
        rerender();
        const again = $('#decision-filter');
        again.focus();
        again.setSelectionRange(again.value.length, again.value.length);
    });
    $('[data-raw-yaml]', panel)?.addEventListener('click', (e) => {
        const file = INJECTED.decisionFiles.find((x) => x.file === e.currentTarget.dataset.rawYaml);
        inspect({ title: file.file, badgeText: file.layer, subtitle: file.path, text: file.raw, yaml: true });
    });
}

// ---------- tabs: Agents / Workflows (existing views, summarised) ----------
function renderAgents() {
    const ex = AGENTS_SUMMARY.executors
        .map(
            (e) =>
                `<tr><td class="mono-code">${esc(e.name)}</td><td>${esc(e.agent)}</td><td class="mono-code">${esc(e.tier)}</td><td>${badge(e.status, e.enabled ? 'success' : '')}</td><td class="mono-code">${esc(e.latency)}</td></tr>`,
        )
        .join('');
    const roles = AGENTS_SUMMARY.roles
        .map(
            (r) =>
                `<tr><td class="mono-code">${esc(r.name)}</td><td class="mono-code">${esc(r.tier)}</td><td class="text-xs">${r.stages.map(esc).join(', ')}</td></tr>`,
        )
        .join('');
    return `<div class="grid gap-4 xl:grid-cols-2">
    ${section('Executors', 'Unchanged existing Agents view (summary)', `<table class="table table-sm"><thead><tr><th>Name</th><th>Agent</th><th>Tier</th><th>Status</th><th>Latency</th></tr></thead><tbody>${ex}</tbody></table>`)}
    ${section('Roles', 'Role → tier routing', `<table class="table table-sm"><thead><tr><th>Role</th><th>Tier</th><th>Stages</th></tr></thead><tbody>${roles}</tbody></table>`)}
  </div>`;
}

function renderWorkflows() {
    return section(
        'Workflow definitions',
        'Unchanged existing Workflows view (summary)',
        `<div class="grid gap-3 md:grid-cols-2">${WORKFLOWS_SUMMARY.map(
            (w) => `<div class="rounded-lg border border-spur-border bg-spur-surface-2 p-3">
        <div class="flex items-center justify-between"><span class="mono-code font-semibold">${esc(w.name)}</span>${badge(w.layer, '', 'badge-outline')}</div>
        <p class="my-2 text-xs text-spur-text-muted">${esc(w.desc)}</p>
        <div class="flex flex-wrap gap-1">${w.states.map((s) => `<span class="badge badge-xs badge-ghost mono-code">${esc(s)}</span>`).join('')}</div></div>`,
        ).join('')}</div>`,
    );
}

// ---------- shell: tabs, routing, theme ----------
const VIEWS = {
    general: [renderGeneral, bindGeneral],
    status: [renderStatus, bindStatus],
    config: [renderConfig, bindConfig],
    decisions: [renderDecisions, bindDecisions],
    agents: [renderAgents, () => {}],
    workflows: [renderWorkflows, () => {}],
};
const DEFAULT_TAB = 'general';
const currentTab = () => {
    const id = location.hash.slice(1);
    return VIEWS[id] ? id : DEFAULT_TAB;
};

function renderTabs(active) {
    const attention = NOUN_STATUSES.filter(needsAttention).length;
    $('#settings-tablist').innerHTML = SPUR_TABS.map(
        (
            t,
        ) => `<button role="tab" id="tab-${t.id}" aria-controls="settings-panel" aria-selected="${t.id === active}" tabindex="${t.id === active ? 0 : -1}"
      class="btn btn-sm ${t.id === active ? 'btn-primary' : 'btn-ghost'} gap-1.5" data-tab="${t.id}">${esc(t.label)}${
          t.badgeTone && attention ? `<span class="badge badge-xs badge-warning">${attention}</span>` : ''
      }</button>`,
    ).join('');
}

function rerender() {
    const tab = currentTab();
    renderTabs(tab);
    const [render, bind] = VIEWS[tab];
    const container = $('#settings-panel-container');
    container.innerHTML = `<div id="settings-panel" role="tabpanel" aria-labelledby="tab-${tab}">${render()}</div>`;
    const panel = $('#settings-panel');
    bind(panel);
    panel.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copy(b.dataset.copy)));
    panel
        .querySelectorAll('[data-goto]')
        .forEach((b) => b.addEventListener('click', () => (location.hash = b.dataset.goto)));
}

$('#settings-tablist').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) location.hash = b.dataset.tab;
});
// Roving tabindex: arrows/Home/End move focus and selection, matching production ModuleTabs.
$('#settings-tablist').addEventListener('keydown', (e) => {
    const ids = SPUR_TABS.map((t) => t.id);
    const i = ids.indexOf(currentTab());
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: ids.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    location.hash = ids[(next + ids.length) % ids.length];
    requestAnimationFrame(() => $(`#tab-${currentTab()}`)?.focus());
});
window.addEventListener('hashchange', rerender);

function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    $('#theme-toggle-label').textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
    $('#theme-toggle-icon').textContent = theme === 'dark' ? '☀' : '☾';
}
$('#theme-toggle').addEventListener('click', () =>
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
);

applyTheme('dark');
rerender();
