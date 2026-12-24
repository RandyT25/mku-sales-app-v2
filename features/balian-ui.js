// Intel → Balian. Salespeople see which of their own customers buy Balian water
// and record feedback; Super Admin gets the company-wide report.
// Renders into #intel-list (called from renderIntelList in lib/app-core.js).
// Uses app-core globals at call time (CUSTOMERS, getRepCustomerList, escHtml,
// feedDisplayName, openCustModal, showToast, waitForGlobal).
import { supabase } from '../lib/supabase-client.js';
import { FEEDBACK_OPTIONS, FIELD_DEFS, optionOf, normalizeValue } from './slow-moving-logic.js';
import { STATUS, custKey, pct, buildCustomers, counts, breakdown, monthly, byProduct, latestFeedback, topCounts } from './balian-logic.js';

const S = {
  rows: null, loading: false, error: null,      // feedback rows (RLS: own, or all for Super Admin)
  q: '', status: '', shown: [],                 // rep list
  edit: null, busy: false,                      // feedback form
  f: { q: '', status: '', sales: '', followupOnly: false }, limit: 40,
};
const $ = id => document.getElementById(id);
const el = () => $('intel-list');
const isReport = () => !!currentRep?.isSuperAdmin;
const disp = n => (typeof feedDisplayName === 'function' ? feedDisplayName(n) : n) || '—';
const num = v => Math.round(v).toLocaleString('id-ID');
const rp = v => 'Rp ' + num(v);
const fmtPct = v => (v === null ? '—' : v + '%');
const date = iso => new Date(iso).toLocaleDateString('id-ID');
const chip = (tone, text) => `<span class="sm-chip sm-tone-${tone}">${escHtml(text)}</span>`;
const statusChip = c => chip(STATUS[c.status].tone, STATUS[c.status].label);
const answerChip = r => chip(optionOf(r.feedback_status)?.tone || 'neutral', optionOf(r.feedback_status)?.label || r.feedback_status);
const option = (v, text, sel) => `<option value="${escHtml(v)}"${sel === v ? ' selected' : ''}>${escHtml(text)}</option>`;
const isNotSetUp = e => /balian_feedback|PGRST205|42P01/.test(`${e?.code} ${e?.message}`);

// ── data ─────────────────────────────────────────────────────────────────
async function fetchFeedback() {
  const all = [];
  for (let from = 0; ; from += 1000) { // PostgREST returns at most 1000 rows per request
    const { data, error } = await supabase.from('balian_feedback')
      .select('id, rep_id, feedback_status, customer_comment, details, created_at, customers(name, area), reps(name)')
      .order('created_at', { ascending: false }).order('id').range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) return all;
  }
}

async function load() {
  if (S.loading) return;
  S.loading = true;
  try { S.rows = await fetchFeedback(); S.error = null; }
  catch (e) {
    console.error('balian feedback', e);
    S.rows = S.rows || [];
    S.error = isNotSetUp(e) ? "Balian feedback isn't set up on the server yet (migration 0021 is not applied)." : "Couldn't load feedback — check your connection.";
  }
  S.loading = false;
  if (!S.edit) render();
}

const months = () => CUSTOMERS.months || [];
// Own customers for a salesperson.
const myCustomers = () => buildCustomers(getRepCustomerList(), months());
// Every feed entry, including the unassigned buckets the other screens skip.
const allEntries = () => Object.entries(CUSTOMERS.by_rep || {}).flatMap(([bucket, v]) =>
  Object.entries(v.customers || {}).map(([code, c]) => ({ ...c, code, sales: disp(bucket), bucket })));

// ── salesperson ──────────────────────────────────────────────────────────
// Newest answer per customer. Own rows only, except when a Super Admin looks at the report.
const myAnswers = () => {
  const m = new Map();
  for (const r of latestFeedback(S.rows || [])) {
    const cur = m.get(r.key);
    if (!cur || r.created_at > cur.created_at) m.set(r.key, r);
  }
  return m;
};

const kpi = (value, label, hint) => `<div class="smd-kpi"><b>${value}</b><span>${label}</span>${hint ? `<small>${hint}</small>` : ''}</div>`;

function repListHtml() {
  const q = S.q.trim().toLowerCase(), answers = myAnswers();
  S.shown = myCustomers()
    .filter(c => (!S.status || c.status === S.status) && (!q || `${c.name} ${c.area}`.toLowerCase().includes(q)))
    .sort((a, b) => (a.status === 'never') - (b.status === 'never') || a.name.localeCompare(b.name));
  if (!S.shown.length) return '<div class="cust-empty">No matching customers</div>';
  const row = (c, i) => {
    const a = answers.get(c.key);
    const bought = c.items.length ? `${num(c.qty)} ctn · last ${c.lastMonth}` : c.lastMonth ? `last ${c.lastMonth}` : 'No Balian this year';
    return `<button class="sm-row" onclick="Balian.open(${i})">
      <span class="sm-row-main"><b>${escHtml(c.name)}</b><small>${escHtml(c.area)}${c.group ? ' · ' + escHtml(c.group) : ''}</small><small>${escHtml(bought)}</small></span>
      <span class="smd-fb-sum">${statusChip(c)}${a ? answerChip(a) : ''}</span></button>`;
  };
  const section = (title, test) => {
    const html = S.shown.map((c, i) => (test(c) ? row(c, i) : '')).filter(Boolean);
    return html.length ? `<div class="sm-sec">${title} <span class="smd-count">${html.length}</span></div><div class="sm-list">${html.join('')}</div>` : '';
  };
  return section('Needs feedback', c => c.status !== 'active' && !answers.has(c.key))
    + section('Feedback recorded', c => c.status !== 'active' && answers.has(c.key))
    + section('Using Balian', c => c.status === 'active');
}

function repHtml() {
  const o = counts(myCustomers());
  return `<div class="sm-wrap">
    <div class="sm-title">Balian Monitoring</div>
    <div class="sm-sub">Who among your customers buys Balian water. Deposit and bottle returns are not counted.</div>
    ${S.error ? `<div class="intel-form-error">${escHtml(S.error)}</div>` : ''}
    <div class="smd-kpis smd-kpis-4">${kpi(o.total, 'Customers')}${kpi(o.active, 'Active', fmtPct(o.activePct))}${kpi(o.stopped, 'Stopped')}${kpi(o.never, 'Never')}</div>
    <div class="smd-note">${noteStatus()}</div>
    <div class="smd-filters">
      <input class="pl-search sm-search" type="search" placeholder="Search customer…" value="${escHtml(S.q)}" oninput="Balian.search(this.value)" autocomplete="off">
      <select class="sm-input" onchange="Balian.filter(this.value)">${option('', 'All statuses', S.status)}${Object.entries(STATUS).map(([v, s]) => option(v, s.label, S.status)).join('')}</select></div>
    <div id="bal-list">${repListHtml()}</div></div>`;
}

function noteStatus() {
  const m = months();
  return `Active = bought in ${escHtml(m.slice(-2).join(' / '))}. Stopped = bought earlier since ${escHtml(m[0] || '')}. Never = no Balian in that period.`;
}

// ── feedback form ────────────────────────────────────────────────────────
function fieldHtml(name) {
  const def = FIELD_DEFS[name], v = S.edit.details[name];
  if (def.type === 'bool') return `<label class="sm-check"><input type="checkbox" ${v ? 'checked' : ''} onchange="Balian.field('${name}',this.checked)"> ${escHtml(def.label)}</label>`;
  const rp = def.type === 'rupiah';
  const t = rp ? 'text" inputmode="numeric' : def.type === 'number' ? 'number" inputmode="decimal" min="0" step="any' : def.type === 'date' ? 'date' : 'text';
  return `<label class="sm-field"><span>${escHtml(def.label)}</span>
    <input class="sm-input" type="${t}" value="${rp ? (v ? fmt(v) : '') : escHtml(String(v ?? ''))}" oninput="${rp ? 'onRpInput(this);' : ''}Balian.field('${name}',this.value)"></label>`;
}

function formHtml() {
  const { c, status, comment, saved } = S.edit, opt = optionOf(status);
  return `<div class="sm-wrap">
    <div class="sm-bar-top"><button class="sm-back" onclick="Balian.back()">‹ Back</button>${statusChip(c)}</div>
    <div class="sm-cust">${escHtml(c.name)}</div>
    <div class="sm-sub">${escHtml(c.area)}${c.group ? ' · ' + escHtml(c.group) : ''} · <button class="smd-link" onclick="Balian.profile()">Customer profile</button></div>
    <div class="smd-ins">${c.items.length ? c.items.map(i => `<div class="smd-li"><span>${escHtml(i.name)} <small>last ${escHtml(i.last)}</small></span><b>${num(i.qty)} ctn</b></div>`).join('') : `<small class="smd-empty">${c.lastMonth ? 'last ' + escHtml(c.lastMonth) : 'No Balian this year'}</small>`}</div>
    ${saved ? `<div class="smd-note">Last feedback ${date(saved)}</div>` : ''}
    <div class="sm-sec">Customer feedback</div>
    <div class="sm-card"><div class="sm-card-body">
      <div class="sm-opts">${FEEDBACK_OPTIONS.map(o => `<button class="sm-opt sm-tone-${o.tone}${o.value === status ? ' on' : ''}" onclick="Balian.pick('${o.value}')">${escHtml(o.label)}</button>`).join('')}</div>
      ${opt ? opt.fields.map(fieldHtml).join('') : ''}
      <label class="sm-field"><span>Customer comment (optional)</span>
        <textarea class="sm-input" rows="2" oninput="Balian.comment(this.value)">${escHtml(comment)}</textarea></label>
    </div></div>
    <button class="sm-primary" ${S.busy || !status ? 'disabled' : ''} onclick="Balian.save()">${S.busy ? 'Saving…' : 'Save feedback'}</button></div>`;
}

// ── Super Admin report ───────────────────────────────────────────────────
const table = (head, rows) => `<div class="smd-scroll"><table class="smd-table"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(r => `<tr>${r.map((v, i) => `<td${i ? '' : ' class="smd-name"'}>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

const statusTable = (title, first, rows) => `<div class="sm-sec">${title}</div>` + table(
  [first, 'Customers', 'Active', 'Stopped', 'Never', 'Active %', 'Qty (ctn)'],
  rows.map(r => [`<b>${escHtml(r.name)}</b>`, r.total, r.active, r.stopped, r.never, fmtPct(r.activePct), num(r.qty)]));

function coverageHtml(entries, latest) {
  const by = new Map();
  for (const e of entries) { if (!by.has(e.sales)) by.set(e.sales, []); by.get(e.sales).push(e); }
  const answers = new Map(); // customer -> Map(salesperson -> newest answer)
  for (const r of latest) {
    if (!answers.has(r.key)) answers.set(r.key, new Map());
    const m = answers.get(r.key), who = disp(r.reps?.name);
    if (!m.has(who)) m.set(who, r); // latest is newest first
  }
  const people = [...by].map(([sales, list]) => {
    // A shared outlet counts as answered for a salesperson only if THEY filled it.
    const custs = buildCustomers(list, months()).map(c => ({ ...c, mine: answers.get(c.key)?.get(sales), other: [...(answers.get(c.key)?.keys() || [])][0] }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const todo = custs.filter(c => c.status !== 'active');
    return { sales, custs, todo: todo.length, got: todo.filter(c => c.mine).length, ...counts(custs) };
  }).sort((a, b) => a.sales.localeCompare(b.sales));

  const summary = table(['Salesperson', 'Customers', 'Active', 'Stopped', 'Never', 'Active %', 'Feedback', 'Qty (ctn)', 'Value'],
    people.map(p => [`<b>${escHtml(p.sales)}</b>`, p.total, p.active, p.stopped, p.never, fmtPct(p.activePct), `${p.got}/${p.todo}<small>${fmtPct(pct(p.got, p.todo))}</small>`, num(p.qty), rp(p.value)]));

  const line = c => `<div class="smd-li"><span>${escHtml(c.name)} <small>${escHtml(c.area)}</small></span>${c.mine ? answerChip(c.mine) : ''}
    <small>${c.items.length ? `${num(c.qty)} ctn · last ${escHtml(c.lastMonth)}` : c.lastMonth ? `last ${escHtml(c.lastMonth)}` : ''}${c.status !== 'active' && !c.mine ? (c.lastMonth ? ' · ' : '') + (c.other ? 'No feedback (answered by ' + escHtml(c.other) + ')' : 'No feedback') : ''}</small></div>`;
  const cards = people.map(p => `<details class="smd-fb"><summary class="smd-fb-top"><b>${escHtml(p.sales)}</b>
      <span class="smd-fb-sum">${chip('good', p.active + ' active')}${chip('warn', p.stopped + ' stopped')}${chip('bad', p.never + ' never')}</span></summary>
    ${['stopped', 'never', 'active'].map(st => {
      const l = p.custs.filter(c => c.status === st);
      return l.length ? `<div class="sm-sec">${STATUS[st].label} (${l.length})</div>${l.map(line).join('')}` : '';
    }).join('')}</details>`).join('');
  return `<div class="sm-sec">By salesperson</div>${summary}
    <div class="smd-note">Feedback = Stopped and Never customers with an answer from that salesperson. A shared outlet appears under each salesperson who sells to it.</div>
    <div class="sm-sec">Customer lists</div>${cards}`;
}

const listHtml = (title, rows) => `<div class="smd-ins"><h4>${title}</h4>${rows.length
  ? rows.map(r => `<div class="smd-li"><span>${escHtml(r.label)}</span><b>${r.count}</b></div>`).join('') : '<small class="smd-empty">No data yet</small>'}</div>`;

function filteredFeedback(latest, byKey) {
  const { q, status, sales, followupOnly } = S.f, needle = q.trim().toLowerCase();
  return latest.filter(r =>
    (!status || r.feedback_status === status) &&
    (!sales || disp(r.reps?.name) === sales) &&
    (!followupOnly || r.details?.followup_required) &&
    (!needle || [r.customers?.name, r.reps?.name, disp(r.reps?.name), r.customer_comment, r.details?.competitor_brand, byKey.get(r.key)?.area]
      .some(v => (v || '').toLowerCase().includes(needle))));
}

function feedbackListHtml(rows, byKey) {
  const item = r => {
    const c = byKey.get(r.key);
    const details = (optionOf(r.feedback_status)?.fields || []).filter(f => r.details?.[f] != null && r.details[f] !== false)
      .map(f => FIELD_DEFS[f].type === 'bool' ? FIELD_DEFS[f].label : `${FIELD_DEFS[f].label}: ${r.details[f]}`);
    return `<div class="smd-fb"><div class="smd-fb-top"><b>${escHtml(r.customers?.name || '—')}</b>
        <span class="smd-fb-sum">${c ? statusChip(c) : ''}${answerChip(r)}</span></div>
      <div class="smd-fb-meta">${escHtml(r.customers?.area || '—')} · ${escHtml(disp(r.reps?.name))} · ${date(r.created_at)}</div>
      ${details.length ? `<div class="smd-fb-det">${details.map(escHtml).join(' · ')}</div>` : ''}
      ${r.customer_comment ? `<div class="smd-fb-cmt">“${escHtml(r.customer_comment)}”</div>` : ''}</div>`;
  };
  return (rows.slice(0, S.limit).map(item).join('') || '<div class="cust-empty">No matching feedback</div>')
    + (rows.length > S.limit ? `<button class="sm-secondary" onclick="Balian.more()">Show more (${rows.length - S.limit} left)</button>` : '');
}

let report = null; // { latest, byKey } of the last render, for the search box
function reportHtml() {
  const entries = allEntries(), custs = buildCustomers(entries, months()), o = counts(custs);
  const latest = latestFeedback(S.rows || []), byKey = new Map(custs.map(c => [c.key, c]));
  report = { latest, byKey };
  const open = latest.filter(r => byKey.get(r.key)?.status !== 'active'); // reasons only from customers not buying now
  const rows = filteredFeedback(latest, byKey);
  const sales = [...new Set(latest.map(r => disp(r.reps?.name)))].sort();
  return `<div class="sm-wrap smd">
    <div class="sm-title">Balian Report</div>
    <div class="sm-sub">All customers in the sales feed. Invoiced Balian water only; deposit and bottle returns are not counted.</div>
    ${S.error ? `<div class="intel-form-error">${escHtml(S.error)}</div>` : ''}
    <div class="sm-sec">Overall</div><div class="smd-kpis">
      ${kpi(o.total, 'Customers')}${kpi(o.active, 'Active', fmtPct(o.activePct))}${kpi(o.stopped, 'Stopped')}${kpi(o.never, 'Never')}${kpi(num(o.qty), 'Qty (ctn)')}
      ${kpi(fmtShort(o.value), 'Sales value')}${kpi(latest.length, 'Feedback')}${kpi(latest.filter(r => r.details?.followup_required).length, 'Follow-ups')}</div>
    <div class="smd-note">${noteStatus()}</div>
    <div class="sm-sec">By month</div>${table(['Month', 'Buying customers', 'Qty (ctn)', 'Value'], monthly(custs, months()).map(m => [escHtml(m.month), m.customers, num(m.qty), rp(m.value)]))}
    <div class="smd-note">The latest month may be incomplete.</div>
    <div class="sm-sec">By product</div>${table(['Product', 'Customers', 'Qty (ctn)', 'Value'], byProduct(custs).map(p => [escHtml(p.name.replace(/^BALIAN /i, '')), p.customers, num(p.qty), rp(p.value)]))}
    ${coverageHtml(entries, latest)}
    ${statusTable('By area', 'Area', breakdown(custs, 'area'))}
    ${statusTable('By customer group', 'Group', breakdown(custs, 'group'))}
    <div class="sm-sec">Market insights</div><div class="smd-ins-grid">
      ${listHtml('Why not buying', topCounts(open.map(r => optionOf(r.feedback_status)?.label), 8))}
      ${listHtml('Competitor brands', topCounts(latest.map(r => r.details?.competitor_brand)))}
      ${listHtml('Requested packaging', topCounts(latest.map(r => r.details?.requested_packaging)))}
      ${listHtml('Rejection reasons', topCounts(open.map(r => r.details?.rejection_reason)))}</div>
    <div class="sm-sec">Customer feedback <span class="smd-count" id="bal-count">${rows.length}</span></div>
    <input class="pl-search sm-search" type="search" placeholder="Search customer, rep, comment…" value="${escHtml(S.f.q)}" oninput="Balian.setF('q',this.value)" autocomplete="off">
    <div class="smd-filters">
      <select class="sm-input" onchange="Balian.setF('status',this.value)">${option('', 'All answers', S.f.status)}${FEEDBACK_OPTIONS.map(x => option(x.value, x.label, S.f.status)).join('')}</select>
      <select class="sm-input" onchange="Balian.setF('sales',this.value)">${option('', 'All salespeople', S.f.sales)}${sales.map(n => option(n, n, S.f.sales)).join('')}</select>
      <label class="sm-check"><input type="checkbox" ${S.f.followupOnly ? 'checked' : ''} onchange="Balian.setF('followupOnly',this.checked)"> Follow-up only</label></div>
    <div id="bal-fb">${feedbackListHtml(rows, byKey)}</div>
    <button class="sm-secondary" onclick="Balian.reload()">Refresh</button>
    <button class="smd-top" aria-label="Back to top" onclick="this.closest('.screen').scrollTo({top:0,behavior:'smooth'})">↑</button></div>`;
}

function refreshFeedback() {
  const rows = filteredFeedback(report.latest, report.byKey);
  $('bal-count').textContent = rows.length;
  $('bal-fb').innerHTML = feedbackListHtml(rows, report.byKey);
}

function render() {
  const host = el(); if (!host || _intelView !== 'balian') return; // a late load must not overwrite another Intel tab
  if (S.rows === null || typeof CUSTOMERS === 'undefined' || !CUSTOMERS.by_rep) {
    host.innerHTML = '<div class="sm-wrap"><div class="cust-loading"><div class="cust-loading-spinner"></div><div class="cust-loading-txt">Loading customer data…</div></div></div>';
    if (S.rows === null) load(); else waitForGlobal('CUSTOMERS').then(render);
    return;
  }
  if (!CUSTOMERS.hasProducts) { // without history every customer would look like "never bought"
    host.innerHTML = '<div class="sm-wrap"><div class="cust-loading"><div class="cust-loading-spinner"></div><div class="cust-loading-txt">Loading purchase history…</div></div></div>';
    window.DashboardData.loadCustomerProducts().then(render).catch(() => {
      host.innerHTML = '<div class="sm-wrap"><div class="cust-empty">Couldn\'t load purchase history — check connection</div><button class="sm-secondary" onclick="Balian.render()">Retry</button></div>';
    });
    return;
  }
  host.innerHTML = S.edit ? formHtml() : isReport() ? reportHtml() : repHtml();
}

// ── actions (window.Balian, called from app-core and inline handlers) ────
window.Balian = {
  render,
  // Tab opened: show what we have, then refetch. Also drops another login's data.
  init() {
    if (S.owner !== currentRep?.repId) Object.assign(S, { owner: currentRep?.repId, rows: null, edit: null, q: '', status: '' });
    render(); load();
  },
  reload() { load(); },
  search(v) { S.q = v; $('bal-list').innerHTML = repListHtml(); }, // only the list, so the box keeps focus
  filter(v) { S.status = v; $('bal-list').innerHTML = repListHtml(); },
  setF(k, v) { S.f[k] = v; S.limit = 40; refreshFeedback(); },
  more() { S.limit += 40; refreshFeedback(); },
  open(i) {
    const c = S.shown[i]; if (!c) return;
    const a = myAnswers().get(c.key);
    S.edit = { c, status: a?.feedback_status || null, comment: a?.customer_comment || '', details: { ...(a?.details || {}) }, saved: a?.created_at };
    render(); el().closest('.screen')?.scrollTo(0, 0);
  },
  back() { S.edit = null; render(); },
  profile() { openCustModal(S.edit.c.sales, S.edit.c.code); },
  pick(v) { S.edit.status = v; render(); },
  field(name, raw) { S.edit.details[name] = normalizeValue(FIELD_DEFS[name].type, raw); },
  comment(v) { S.edit.comment = v; },
  async save() {
    const e = S.edit;
    if (S.busy || !e?.status) return;
    S.busy = true; render();
    try {
      await waitForGlobal('CustomerIdentity');
      const customerId = await window.CustomerIdentity.getOrCreateCustomerId(e.c.name, e.c.area);
      // only the fields that belong to the chosen answer, so a changed answer leaves nothing stale
      const details = Object.fromEntries(optionOf(e.status).fields.filter(f => e.details[f] != null).map(f => [f, e.details[f]]));
      const { error } = await supabase.from('balian_feedback').insert({
        customer_id: customerId, feedback_status: e.status, customer_comment: normalizeValue('text', e.comment), details });
      if (error) throw error;
      showToast('Feedback saved ✓', 3000);
      S.edit = null;
      await load();
    } catch (err) {
      console.error('balian save', err);
      showToast(isNotSetUp(err) ? "Balian feedback isn't set up on the server yet (migration 0021 is not applied)." : "Couldn't save — check your connection and try again", 4000);
    } finally { S.busy = false; render(); }
  },
};
