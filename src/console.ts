import type { Case, Entry, Action } from './domain.js';

const el = (id: string) => document.getElementById(id)!;
const search = el('search') as HTMLInputElement;
const escapeText = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const dollars = (n: number) => (n / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const views = { inbox: 'Servicing inbox', queue: 'Approval queue', audit: 'Compliance review' };
const states = { pending: 'Review', executed: 'Executed', rejected: 'Rejected', denied: 'Denied', new: 'New' };
let view: keyof typeof views = 'inbox';
let cases: Case[] = [];
let selected = '';
let generation = 0;

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/api/' + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function describe(a: Action) {
  switch (a.type) {
    case 'waiver': return 'Waive ' + dollars(a.cents) + ' fee';
    case 'plan': return 'Enroll in a ' + a.months + '-month plan';
    case 'payoff': return 'Issue payoff quote';
    case 'hardship': return 'Activate hardship assistance';
    case 'documents': return 'Request documents';
    case 'complaint': return 'Escalate complaint';
    case 'dispute': return 'Refer to investigations';
  }
}

function badge(c: Case) {
  return `<span class="tag ${c.status}">${states[c.status]}</span>`;
}

function summary(c: Case) {
  const a = c.account;
  return `<div class="row"><small>${a.id} / ${c.id}</small>${badge(c)}</div>
    <h2>${escapeText(c.subject)}</h2><p>${escapeText(c.body)}</p>
    <div class="facts">${[
      ['Balance', dollars(a.balanceCents)], ['Days past due', a.daysPastDue],
      ['Prior plans', a.priorPlans], ['Prior waivers', a.priorWaivers],
      ['Last waiver', a.daysSinceWaiver === null ? 'None' : a.daysSinceWaiver + 'd ago']
    ].map(([label, value]) => `<div><small>${label}</small><b>${value}</b></div>`).join('')}</div>`;
}

function assessment(c: Case) {
  const p = c.proposal, d = c.decision;
  if (!p || !d) return view === 'audit' ? '' : '<button class="primary" id="propose">Run proposer</button><p>Permitted information requests, quotes and referrals run automatically.</p>';
  return `<section><div class="row"><small>Rule-based proposer</small><small>${Math.round(p.confidence * 100)}% confidence</small></div>
    <h3>${describe(p.action)}</h3>${escapeText(p.rationale)}</section>
    <section><div class="row"><strong>Policy decision · ${d.outcome}</strong><small>${d.version}</small></div>
    ${d.rules.map(r => `<div class="rule"><code class="${r.result}">${r.result}</code>
      <div><b>${r.id}</b><br>${escapeText(r.evidence)}</div></div>`).join('')}</section>
    ${c.review ? `<p><b>${c.review.verdict === 'approve' ? 'Approved' : 'Rejected'} by ${escapeText(c.review.operator)}</b> · ${escapeText(c.review.reason)}</p>` : ''}
    ${c.receipt ? `<section class="done">Simulated · ${escapeText(c.receipt.effect)}<br><small>Action key: ${c.key}</small></section>` : ''}
    ${c.status === 'pending' && view !== 'audit' ? `<form id="review">
      <label>Operator ID<input name="operator" required maxlength="60" value="demo-operator"></label>
      <label>Decision reason<textarea name="reason" required maxlength="600" placeholder="Explain your decision"></textarea></label>
      <div class="row"><button value="reject" class="reject">Reject</button><button value="approve" class="primary">Approve &amp; execute</button></div></form>` : ''}`;
}

async function mutate(c: Case, op: string, body = {}) {
  const buttons = el('detail').querySelectorAll('button');
  buttons.forEach(b => b.disabled = true);
  try {
    await request('inbox/' + c.id + '/' + op, body);
    await refresh();
  } catch (error) {
    el('error').textContent = String(error);
  } finally { buttons.forEach(b => b.disabled = false); }
}

async function render() {
  const token = ++generation;
  el('error').textContent = '';
  el('title').textContent = views[view];
  for (const id of Object.keys(views)) el(id).setAttribute('aria-pressed', String(id === view));
  el('queue').textContent = 'Approvals (' + cases.filter(c => c.status === 'pending').length + ')';
  const visible = cases.filter(c => (view !== 'queue' || c.status === 'pending') &&
    [c.id, c.subject, c.account.id, c.body].join(' ').toLowerCase().includes(search.value.toLowerCase()));
  const current = visible.find(c => c.id === selected) ?? visible[0];
  const detail = el('detail');
  el('list').replaceChildren();
  if (!current) {
    detail.textContent = search.value ? 'No matching cases.' : 'No cases awaiting approval.';
    return;
  }
  selected = current.id;
  for (const c of visible) {
    const button = document.createElement('button');
    button.setAttribute('aria-pressed', String(c === current));
    button.innerHTML = `<div class="row"><small>${c.account.id}</small>${badge(c)}</div>
      <strong>${escapeText(c.subject)}</strong><div class="preview">${escapeText(c.body)}</div>`;
    button.onclick = () => { selected = c.id; void render(); };
    el('list').append(button);
  }
  detail.innerHTML = summary(current) + assessment(current);
  if (view === 'audit') {
    const path = 'audit?accountId=' + current.account.id;
    try {
      const entries = await request<Entry[]>(path);
      if (token !== generation) return;
      detail.insertAdjacentHTML('beforeend', `<div class="row"><h3>Account timeline</h3><a href="/api/${path}&download">Export JSON</a></div>
        ${entries.map(e => `<details><summary>#${e.seq} · ${e.kind} · ${e.at}</summary><pre>${escapeText(JSON.stringify(e.data, null, 2))}</pre></details>`).join('')}`);
    } catch (error) { if (token === generation) el('error').textContent = String(error); }
    return;
  }
  if (el('propose')) el('propose').onclick = () => void mutate(current, 'propose');
  const form = el('review') as HTMLFormElement | null;
  if (form) form.onsubmit = e => {
    e.preventDefault();
    void mutate(current, (e.submitter as HTMLButtonElement).value,
      { key: current.key, ...Object.fromEntries(new FormData(form)) });
  };
}

async function refresh() {
  try { cases = await request<Case[]>('inbox'); await render(); }
  catch (error) { el('error').textContent = 'Refresh failed. ' + String(error); }
}

for (const id of Object.keys(views) as (keyof typeof views)[]) {
  el(id).onclick = () => { view = id; search.value = ''; void refresh(); };
}
search.oninput = render;
el('refresh').onclick = refresh;
void refresh();
