const answerPath = /^\/question\/[1-9][0-9]{0,29}\/answer\/([1-9][0-9]{0,29})\/?$/;

export function normalizeSearchResponse(payload, { fixture = false, approveResult = () => false } = {}) {
  if (payload?.Code !== 0 || !Array.isArray(payload.Data?.Items)) {
    throw new Error('Search response unavailable');
  }
  const answers = new Map();
  for (const item of payload.Data.Items.slice(0, 10)) {
    if (String(item?.ContentType).toLowerCase() !== 'answer') continue;
    if (typeof item.Url !== 'string') continue;
    let url;
    try { url = new URL(item.Url); } catch { continue; }
    const hosts = fixture ? ['fixture.invalid'] : ['www.zhihu.com', 'zhihu.com'];
    if (!hosts.includes(url.hostname) || url.protocol !== 'https:' || url.port || url.username || url.password) continue;
    const id = url.pathname.match(answerPath)?.[1];
    if (!id) continue;
    const title = typeof item.Title === 'string' ? item.Title.trim() : '';
    const summary = typeof item.ContentText === 'string' ? item.ContentText.trim() : '';
    if (!title || title.length > 240 || !summary || summary.length > 500) continue;
    const answerId = fixture ? `test-${id}` : id;
    const result = { answerId, title, summary, sourceUrl: fixture ? null : url.href, matchable: item.ContentID === id };
    if (fixture || approveResult(result) === true) {
      if (!answers.has(answerId)) answers.set(answerId, result);
    }
  }
  return [...answers.values()];
}
