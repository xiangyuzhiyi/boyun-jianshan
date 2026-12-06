export const sample = {
  id: 'test-930000000000000001',
  title: '周末第一次体验陶艺，怎么准备？',
  summary: '分享捏杯和上釉的准备事项，末尾提到可预约体验课，也可以选购工具包。',
  lines: [
    '先练习把泥团捏成杯形，再慢慢修薄杯壁。',
    '想试课，可点报名卡预约体验课。',
    '需要材料，可点商品卡购买工具包。'
  ],
  evidence: [
    { line: 2, kind: 'registration', anchor: '点报名卡预约体验课', note: '第 2 行引导读者通过报名卡预约陶艺体验课。' },
    { line: 3, kind: 'purchase', anchor: '点商品卡购买工具包', note: '第 3 行引导读者通过商品卡购买陶艺工具包。' }
  ]
};

const newAnswer = {
  ContentType: 'Answer', ContentID: '930000000000000002',
  Title: '周末做陶艺时，泥料怎么保存？', ContentText: '用湿布和密封袋保湿，避免泥料直接吹风。',
  Url: 'https://fixture.invalid/question/100/answer/930000000000000002'
};
const reviewedAnswer = {
  ContentType: 'Answer', ContentID: sample.id.slice(5), Title: sample.title, ContentText: sample.summary,
  Url: `https://fixture.invalid/question/100/answer/${sample.id.slice(5)}`
};

export function fixtureSearch(query) {
  const matches = [newAnswer, reviewedAnswer].filter((item) => (item.Title + ' ' + item.ContentText).includes(query));
  return { Code: 0, Data: { Items: matches } };
}

export const fixtureModel = {
  async screen({ title, summary }) {
    if (title !== sample.title || summary !== sample.summary) throw new Error('Unknown synthetic screening input');
    return 'explicit_promotion';
  },
  async summarize({ line, kind, anchor }) {
    const evidence = sample.evidence.find((item) => item.line === line && item.kind === kind && item.anchor === anchor);
    if (!evidence) throw new Error('Unknown synthetic summary input');
    return evidence.note;
  }
};

export const matchingVote = { decision: 'yes', openedSource: true, kind: 'registration', line: 2, quote: '点报名卡预约体验课' };
export const otherEvidenceVote = { decision: 'yes', openedSource: true, kind: 'purchase', line: 3, quote: '点商品卡购买工具包' };
export const noVote = { decision: 'no', openedSource: true };
export const unsureVote = { decision: 'unsure', openedSource: false, reason: 'insufficient' };
