// Run with npm test. Add --capture to save local screenshots.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require(process.env.FOX_PLAYWRIGHT || 'playwright');
const out = path.join(__dirname, '..', 'artifacts');
const file = path.join(__dirname, '..', 'index.html');
const home = 'http://127.0.0.1:53782/judge/';
const capture = process.argv.includes('--capture');
const samples = {
  '化妆品': { ids: ['315292199','40991617507','2099127964357216078'], hints: [[],['promotion'],['dispute']] },
  '家居装修': { ids: ['2099158867523519868','27383285','2010407698462700459'], hints: [['promotion'],[],[]] }
};
async function stored(page) {
  return page.evaluate(async () => {
    const local = Object.fromEntries(Object.entries(localStorage));
    if (!(await indexedDB.databases()).some(db => db.name === 'fox-judge-v2:rounds')) return {local, rounds: []};
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open('fox-judge-v2:rounds'); req.onsuccess = () => ok(req.result); req.onerror = () => fail(req.error);
    });
    try {
      const rounds = await new Promise((ok, fail) => {
        const rows = [], req = db.transaction('rounds').objectStore('rounds').openCursor();
        req.onsuccess = () => { const c = req.result; if (!c) return ok(rows); rows.push([c.key, c.value]); c.continue(); };
        req.onerror = () => fail(req.error);
      });
      return {local, rounds};
    } finally { db.close(); }
  });
}
async function run() {
  if (capture) await fs.mkdir(out, {recursive:true});
  const html = await fs.readFile(file), hash = crypto.createHash('sha256').update(html).digest('hex');
  const browser = await chromium.launch({channel:'msedge', headless:true, args:['--disable-background-networking']});
  try {
    const ctx = await browser.newContext({offline:true, serviceWorkers:'block', viewport:{width:1280,height:720}, reducedMotion:'reduce', acceptDownloads:true});
    await ctx.grantPermissions(['clipboard-read','clipboard-write'], {origin:new URL(home).origin});
    const unexpected = [], errors = [], visits = []; let popupUrl = null;
    ctx.on('page', p => {
      p.on('pageerror', e => errors.push(e.message));
      p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    });
    await ctx.route('**/*', async r => {
      const q = r.request(), url = q.url();
      if (q.method() === 'GET' && q.isNavigationRequest() && q.resourceType() === 'document') {
        if (url === home) { visits.push('入口'); return r.fulfill({body:html,contentType:'text/html; charset=utf-8'}); }
        if (popupUrl && url === popupUrl) { visits.push('本地原文替身'); popupUrl = null; return r.fulfill({body:'<meta charset="utf-8"><title>离线原文替身</title>',contentType:'text/html; charset=utf-8'}); }
      }
      unexpected.push(q.method()+' '+url); return r.abort();
    });
    await ctx.routeWebSocket('**/*', ws => { unexpected.push('WebSocket '+ws.url()); ws.close(); });
    const p = await ctx.newPage(), l = s => p.locator(s), click = s => l(s).click(), txt = s => l(s).innerText();
    p.setDefaultTimeout(9000);
    const short = {width:1024,height:600}, desk = {width:1280,height:720};
    const noOverflow = async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),'页面横向溢出');
    const visible = s => l(s).waitFor({state:'visible'});
    const query = async q => { await l('#searchQuery').fill(q); await l('#searchQuery').press('Enter'); };
    const verifyResults = async q => {
      const sample=samples[q]; assert.equal(await l('#searchQuery').inputValue(), q);
      assert.match(await txt('#searchStatus'), /找到 3 条结果/);
      assert.equal(await l('#searchResults article:visible').count(), 3);
      assert.equal(await l('#searchResults .answer-text:visible').count(), 3);
      const rows = await l('#searchResults article').evaluateAll(ns => ns.map(n => {
        const a = n.querySelector('a'); return [a.href, a.target, a.rel, [...n.querySelectorAll('.flag')].map(f=>f.dataset.kind)];
      }));
      rows.forEach(([url,target,rel,hints], i) => {
        assert.equal(new URL(url).origin,'https://www.zhihu.com');
        assert.match(new URL(url).pathname,new RegExp('/answer/'+sample.ids[i]+'$'));
        assert.equal(target,'_blank'); assert.deepEqual(rel.split(/\s+/).sort(),['noopener','noreferrer']);
        assert.deepEqual(hints,sample.hints[i]);
      });
    };
    await p.goto(home,{waitUntil:'networkidle'});
    await visible('#experienceNotice');
    assert.match(await txt('#guideCount'), /第 1 步，共 3 步/);
    assert.match(await txt('#experienceNotice'), /我是看山/);
    await click('#guideNext'); await click('#guideNext');
    assert.match(await txt('#experienceNotice'), /模拟/);
    await click('#guideNext'); await visible('#home');
    const initial = await stored(p); assert.equal(initial.rounds.length,0);
    await click('#searchOpen');
    const preset = async q => { await p.getByRole('button',{name:`试搜「${q}」`,exact:true}).click(); await verifyResults(q); };
    await preset('化妆品'); assert.match(await txt('#searchScope'),/无标签表示当前无提示/);
    const promo = '#searchResults .flag[data-kind=promotion]', dispute = '#searchResults .flag[data-kind=dispute]';
    assert.match(await txt(promo), /模拟推广提示/); assert.match(await txt(dispute), /有争议/);
    await click(dispute); assert.match(await txt('#searchResults .note:visible'), /模拟投票.*46%/); await click(dispute);
    const cardCheck = async (id, reason) => {
      const box=l('#'+id); assert.equal(await box.count(),1);
      assert.deepEqual(await box.locator('h4').allTextContents(),['AI 初筛','评审团结论','团队复核']);
      assert.match(await box.locator('.ev-layer--vote').innerText(),/69%/);
      assert.match(await box.locator('.ev-layer--vote').innerText(),reason);
      assert.equal(await box.locator('.ev-layer').last().locator('p').innerText(),'复核结果和评审团多数的判断一致。');
      assert.equal(await box.locator('details,.ev-foot,.ev-state').count(),0);
      if(capture) await box.screenshot({path:path.join(out,'fox-judge-rc2-'+id+'.png'),animations:'disabled'});
    };
    await click(promo); await cardCheck('cleanserEvidence',/商品入口.*红包/);
    const searchShot = capture ? await p.screenshot({animations:'disabled'}) : null;
    const link = l('#searchResults article').nth(1).locator('a'); popupUrl = await link.getAttribute('href');
    const [tab] = await Promise.all([p.waitForEvent('popup'),link.click()]);
    await tab.waitForLoadState(); assert.equal(await tab.title(),'离线原文替身'); assert.equal(await tab.evaluate(()=>window.opener),null);
    await tab.close(); await p.bringToFront(); await visible('#searchScreen'); await verifyResults('化妆品');
    assert.equal(await l(promo).getAttribute('aria-expanded'),'true'); assert.deepEqual(await stored(p),initial);
    await p.setViewportSize(short); await noOverflow(); await preset('家居装修'); await click(promo);
    await cardCheck('renovationEvidence',/装修服务平台/); assert.match(await txt('#renovationEvidence .ev-layer:first-child'),/摘要里未见装修平台推荐/); await noOverflow();
    for (const width of [390,320]) {
      await p.setViewportSize({width,height:780}); await noOverflow(); await click('#renovationEvidence > summary'); await l('#renovationEvidence .ev-sheet').waitFor({state:'hidden'}); await click(promo); await visible('#renovationEvidence .ev-sheet');
    }
    await p.setViewportSize(short);
    await query('FOX-RC-NOMATCH-031'); assert.equal(await l('#searchResults article').count(),0); assert.match(await txt('#searchStatus'),/没有找到/);
    assert.deepEqual(await stored(p), initial);
    await click('#goHome'); await click('#openGame'); await visible('#draftScreen');
    const titles = [];
    for (let i=1;i<=15;i++) {
      assert.equal((await txt('#stepLabel')).replace(/\s+/g,' '), `第 ${i} 题 / 15 · 已答 ${i-1}`);
      titles.push(await txt('#title'));
      await p.getByRole('button',{name:'未见明确推广线索',exact:true}).click(); await visible('#result');
      assert.match(await txt('#result'), /演示数据/); assert.equal(await txt('#share-title'),'模拟投票比例');
      assert.match(await txt('#majorityText'), /模拟多数/); assert.match(await txt('#commentSeedNote'),/预置评论.*演示/);
      await click('#next');
      if (i===1) {
        await visible('#draftScreen'); const snapshot = await stored(p); assert.equal(Object.keys(snapshot.rounds[0][1].votes).length,1);
        const title = await txt('#title'); await click('#goHome'); await click('#searchOpen'); await preset('家居装修');
        assert.deepEqual(await stored(p), snapshot); await click('#goHome'); await click('#openGame'); await visible('#draftScreen');
        assert.equal(await txt('#title'),title); assert.deepEqual(await stored(p),snapshot);
      }
    }
    await visible('#done'); assert.equal(await txt('#completedCount'),'15'); assert.equal(new Set(titles).size,15);
    const entries = await l('#summaryList button').allTextContents(); assert.equal(entries.length,15);
    const finished = await stored(p); assert.equal(finished.rounds.length,1); assert.equal(Object.keys(finished.rounds[0][1].votes).length,15);
    await noOverflow(); await p.setViewportSize(desk); await noOverflow();
    const summaryShot = capture ? await p.screenshot({animations:'disabled'}) : null;
    await p.setViewportSize(short); await click('#openSummarySearch'); await verifyResults('化妆品'); await noOverflow();
    await click('#returnToSummary'); await visible('#done'); assert.deepEqual(await l('#summaryList button').allTextContents(), entries);
    await l('#summaryList button').last().click(); await visible('#readbackHeading'); assert.match(await txt('#reviewTitle'),new RegExp('^'+titles[14].replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$'));
    await click('#next'); await visible('#done'); assert.deepEqual(await stored(p),finished);
    await click('#openShareCard'); await visible('#shareDialog');
    await p.waitForFunction(()=>document.getElementById('shareImage').naturalWidth===1080);
    await noOverflow();
    const [download] = await Promise.all([p.waitForEvent('download'),click('#saveShareCard')]);
    assert.match(download.suggestedFilename(),/\.png$/i); assert.equal(await download.failure(),null);
    const bytes = await fs.readFile(await download.path()); assert.ok(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')));
    const dimensions = await p.evaluate(async data => {
      const im = new Image(); im.src='data:image/png;base64,'+data; await im.decode(); return [im.naturalWidth,im.naturalHeight];
    },bytes.toString('base64')); assert.deepEqual(dimensions,[1080,1350]);
    await click('#copyShare'); await p.waitForFunction(()=>document.getElementById('copyStatus').textContent==='配文已复制。');
    const copied = await p.evaluate(()=>navigator.clipboard.readText()); assert.equal(copied,await l('#sharePreview').inputValue()); assert.match(copied,/拨云见山.*15 道题/);
    await l('#shareDialog').getByRole('button',{name:'关闭',exact:true}).click(); assert.deepEqual(await stored(p),finished);
    assert.deepEqual(visits,['入口','本地原文替身']); assert.deepEqual(unexpected,[]); assert.deepEqual(errors,[]);
    if(capture) { await fs.writeFile(path.join(out,'fox-judge-rc2-search.png'),searchShot); await fs.writeFile(path.join(out,'fox-judge-rc2-summary.png'),summaryShot); }
    console.log(`通过：Edge ${browser.version()}；入口 SHA256 ${hash}；两个专题各三条、三态与无匹配、原文替身、搜索未改轮次、实际作答15题、模拟标识、小结与回看往返、PNG ${dimensions.join('×')} ${bytes.length} 字节、实际复制配文。${short.width}×${short.height} 短视口操作通过。观察请求：${visits.join('、')}；其他请求/页面错误：0。`);
  } finally { await browser.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
