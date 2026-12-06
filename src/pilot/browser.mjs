import { PGlite } from '@electric-sql/pglite';
import { sample, fixtureSearch, matchingVote, noVote, otherEvidenceVote, unsureVote } from './fixture.mjs';
import { normalizeSearchResponse } from './providers.mjs';
import { createPilot } from './pilot.mjs';

const get = (id) => document.getElementById(id);
const $ = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const cases = {
  pass: [matchingVote, matchingVote, matchingVote, matchingVote, noVote],
  low: [matchingVote, matchingVote, noVote, unsureVote, unsureVote],
  dispute: [matchingVote, matchingVote, otherEvidenceVote, otherEvidenceVote, noVote],
  uncertain: [matchingVote, matchingVote, unsureVote, unsureVote, unsureVote, unsureVote]
};
const outcomes = {
  qualified: '达到测试提示门槛', low_turnout: '有效票不足，只归档', no_promotion: '未见明确推广线索，只归档',
  disputed: '投票分歧，只归档', evidence_conflict: '证据位置或线索有分歧，只归档',
  insufficient_evidence: '同一处线索的证据不足，只归档', uncertain: '多数无法判断，保留题库并标记'
};
let db;
let pilot;
let reviewCard;
let result;
let busy = false;
let deadline;
let lastQuery = $.query.value;
const actionIds = ['pass', 'low', 'dispute', 'uncertain', 'reset', 'seal', 'search'];
const scenarioIds = ['pass', 'low', 'dispute', 'uncertain'];

function setActiveScenario(active) {
  for (const id of scenarioIds) {
    const button = get(id);
    const selected = id === active;
    button.classList.toggle('ink-button', selected);
    button.classList.toggle('line-button', !selected);
  }
}

function report(text, error = false) {
  $.feedback.textContent = text;
  $.feedback.dataset.error = String(error);
}

function renderState() {
  for (const id of actionIds) get(id).disabled = busy || !pilot;
  $.phase.textContent = result ? '已封存' : reviewCard ? (reviewCard.open ? '收票中' : '已截止') : pilot ? '待演练' : '正在准备';
  $.seal.hidden = !reviewCard || Boolean(result);
  $.verdict.hidden = !result?.tally;
  if (result?.tally) {
    const { yes, no, unsure, valid, sameEvidence } = result.tally;
    const total = result.tally.total ?? valid + unsure;
    const title = document.createElement('strong');
    title.textContent = outcomes[result.status];
    const counts = document.createElement('p');
    counts.className = 'counts';
    counts.textContent = `共 ${total} 票：有效 ${valid} 票（有 ${yes}／未见 ${no}），无法判断 ${unsure} 票。同一处线索 ${sameEvidence} 票。`;
    $.verdict.replaceChildren(title, counts);
  }
  const progress = result ? (result.notice === 'published' ? 3 : 2) : reviewCard ? 1 : 0;
  ['vote', 'seal', 'search'].forEach((step, index) => {
    const element = get(`step-${step}`);
    element.dataset.state = index < progress ? 'done' : index === progress ? 'now' : 'next';
    if (index === progress) element.setAttribute('aria-current', 'step');
    else element.removeAttribute('aria-current');
  });
}

function resultCard(item) {
  const article = document.createElement('article');
  article.className = 'result';
  const title = document.createElement('h3');
  title.textContent = item.title;
  const summary = document.createElement('p');
  summary.textContent = item.summary;
  article.append(title, summary);
  if (item.sourceUrl) {
    const link = document.createElement('a');
    link.href = item.sourceUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = '查看知乎原文';
    article.append(link);
  }
  if (item.notice) {
    const details = document.createElement('details');
    details.className = 'notice';
    details.open = true;
    const label = document.createElement('summary');
    label.textContent = '测试推广提示';
    label.className = 'notice-tag';
    const proof = document.createElement('p');
    proof.textContent = `模拟 AI 归纳｜${item.notice.summary}`;
    details.append(label, proof);
    article.append(details);
  }
  return article;
}

async function search() {
  const feed = async (term) => normalizeSearchResponse(fixtureSearch(term), { fixture: true });
  const found = await pilot.search(lastQuery, feed);
  get('search-status').textContent = found.scope === 'collected'
    ? `仅搜索已收录回答（模拟接口失败） · ${found.items.length} 条`
    : `模拟知乎搜索 · ${found.items.length} 条`;
  $.results.replaceChildren(...found.items.map(resultCard));
  if (!found.items.length) {
    const empty = document.createElement('p');
    empty.className = 'info';
    empty.textContent = '没有匹配回答。可试搜「陶艺」。';
    $.results.append(empty);
  }
}

async function loadDatabaseAssets() {
  const assets = JSON.parse(get('pglite-assets').textContent);
  async function asset(encoded) {
    const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
    const decompressed = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(decompressed).arrayBuffer();
  }
  const [engine, initializer, fs, migration] = await Promise.all(
    [assets.engine, assets.initializer, assets.fs, assets.migration].map(asset)
  );
  return {
    options: {
      pgliteWasmModule: await WebAssembly.compile(engine),
      initdbWasmModule: await WebAssembly.compile(initializer),
      fsBundle: new Blob([fs])
    },
    migration: new TextDecoder().decode(migration)
  };
}

let assets;
async function reset(silent = false) {
  clearTimeout(deadline);
  if (db) await db.close();
  pilot = undefined;
  reviewCard = undefined;
  result = undefined;
  setActiveScenario(null);
  $.query.value = lastQuery = '陶艺';
  assets ??= await loadDatabaseAssets();
  db = await PGlite.create(assets.options);
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
  await db.exec(assets.migration);
  pilot = createPilot(db, { period: 'test-browser' });
  report(silent ? '' : '已重开本次演练。');
  await search();
}

async function settle(simulateExpiry) {
  if (simulateExpiry) await pilot.advanceToDeadline();
  const settled = await pilot.seal();
  reviewCard = await pilot.reviewCard();
  clearTimeout(deadline);
  if (settled.status === 'open') {
    armDeadline();
    return;
  }
  result = settled;
  if (result.status === 'qualified' && result.notice !== 'published') {
    report('结算已封存，提示尚未生成。', true);
  } else if (result.status === 'uncertain') {
    report('已标记无法判断，题目保留，搜索不挂提示。');
  } else {
    report('封存完成，右侧搜索已更新。');
  }
  await search();
}

function armDeadline() {
  clearTimeout(deadline);
  if (reviewCard?.open) {
    const remaining = new Date(reviewCard.closesAt).getTime() - Date.now();
    deadline = setTimeout(() => {
      if (busy) {
        deadline = setTimeout(armDeadline, 100);
        return;
      }
      void run(() => settle(false));
    }, Math.max(remaining, 100));
  }
}

async function run(operation) {
  if (busy) return;
  busy = true;
  renderState();
  try {
    await operation();
  } catch {
    report('操作未完成。请重开本次演练后再试。', true);
  } finally {
    busy = false;
    renderState();
  }
}

function click(id, action) { get(id).addEventListener('click', () => void run(action)); }

get('question-title').textContent = sample.title;
get('question-summary').textContent = sample.summary;
for (const line of sample.lines) {
  const row = document.createElement('li');
  row.textContent = line;
  get('source-lines').append(row);
}
click('seal', () => settle(true));
click('reset', reset);
for (const [id, votes] of Object.entries(cases)) click(id, async () => {
  await reset();
  setActiveScenario(id);
  await pilot.admit();
  reviewCard = await pilot.reviewCard();
  for (const [index, vote] of votes.entries()) {
    const status = await pilot.vote(`reviewer-${index + 1}`, vote);
    if (status !== 'accepted') throw new Error(`Scenario vote: ${status}`);
  }
  if (id === 'pass' && await pilot.vote('reviewer-1', noVote) !== 'duplicate') throw new Error('Duplicate vote accepted');
  await settle(true);
  if (id === 'pass') report('重复票已拦截。达标提示已进入搜索。');
});
get('search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  lastQuery = $.query.value.trim();
  void run(async () => {
    await search();
    report(`已搜索「${lastQuery}」，结果见右侧。`);
  });
});
void run(() => reset(true));
