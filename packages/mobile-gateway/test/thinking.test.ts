// What a cat thought before it answered (protocol v1, `Message.thinking`): the desktop's merge of the streamed
// thinking and the provider's own summary. All data here is made up (the repository is public).
import assert from 'node:assert/strict';
import test from 'node:test';
import { mapMessage, type UpstreamMessage } from '../src/model/messages.ts';
import { thinkingOf } from '../src/model/thinking.ts';

const MAIN = 'thread_demo_main';
const TURN = 'inv_demo_7';
const cats = () => ({ name: '示例猫', model: null });

const summary = (content: string, owner: Partial<{ threadId: string; catId: string; turnInvocationId: string }> = {}) => ({
  providerSummary: { v: 1, owner: { threadId: MAIN, catId: 'demo-cat', turnInvocationId: TURN, ...owner }, content },
});

const reply = (over: Partial<UpstreamMessage> = {}): UpstreamMessage => ({
  id: 'msg_demo_0301',
  type: 'assistant',
  from: { kind: 'agent', catId: 'demo-cat' },
  catId: 'demo-cat',
  content: '改好了，示例测试都过了。',
  timestamp: 1795960000000,
  lifecycle: { kind: 'response', status: 'complete', invocationId: TURN },
  ...over,
});

test('nothing thought: no thinking', () => {
  assert.equal(thinkingOf(reply(), MAIN), undefined);
  assert.equal(thinkingOf(reply({ thinking: '  \n ' }), MAIN), undefined);
});

test('streamed thinking alone, with its line ends made plain and its edges trimmed', () => {
  assert.equal(thinkingOf(reply({ thinking: '\r\n先看示例文件。\r\n\r\n再改。  ' }), MAIN), '先看示例文件。\n\n再改。');
});

test("the provider's summary alone counts only when it is this reply's own", () => {
  assert.equal(thinkingOf(reply({ extra: summary('示例总结。') }), MAIN), '示例总结。');
  assert.equal(thinkingOf(reply({ extra: summary('示例总结。', { turnInvocationId: 'inv_demo_other' }) }), MAIN), undefined);
  assert.equal(thinkingOf(reply({ extra: summary('示例总结。', { catId: 'other-cat' }) }), MAIN), undefined);
  assert.equal(thinkingOf(reply({ extra: summary('示例总结。', { threadId: 'thread_demo_other' }) }), MAIN), undefined);
  assert.equal(thinkingOf(reply({ extra: { providerSummary: { v: 2, owner: {}, content: 'x' } } }), MAIN), undefined);
});

test("without a response lifecycle the turn is the stream's", () => {
  const extra = { ...summary('示例总结。'), stream: { turnInvocationId: TURN } };
  assert.equal(thinkingOf(reply({ lifecycle: undefined, extra }), MAIN), '示例总结。');
  const byInvocation = { ...summary('示例总结。'), stream: { invocationId: TURN } };
  assert.equal(thinkingOf(reply({ lifecycle: undefined, extra: byInvocation }), MAIN), '示例总结。');
});

test('both carry the same words: shown once', () => {
  assert.equal(thinkingOf(reply({ thinking: '同一段。', extra: summary('同一段。') }), MAIN), '同一段。');
  // The summary inside the thinking, or the thinking inside the summary: the longer one.
  assert.equal(thinkingOf(reply({ thinking: '第一段。\n\n同一段。', extra: summary('同一段。') }), MAIN), '第一段。\n\n同一段。');
  assert.equal(thinkingOf(reply({ thinking: '同一段。', extra: summary('同一段。\n\n第二段。') }), MAIN), '同一段。\n\n第二段。');
  // Separator lines in the thinking do not hide a match.
  assert.equal(thinkingOf(reply({ thinking: '甲。\n\n---\n\n乙。', extra: summary('甲。\n\n乙。') }), MAIN), '甲。\n\n---\n\n乙。');
});

test("paragraphs only the summary has are added after the thinking, under a rule", () => {
  assert.equal(
    thinkingOf(reply({ thinking: '甲。\n\n乙。', extra: summary('乙。\n\n丙。') }), MAIN),
    '甲。\n\n乙。\n\n---\n\n丙。',
  );
  // Every summary paragraph already somewhere in the thinking: the thinking as it is.
  assert.equal(thinkingOf(reply({ thinking: '甲。\n\n乙。\n\n丙。', extra: summary('丙。\n\n甲。') }), MAIN), '甲。\n\n乙。\n\n丙。');
  // Every thinking paragraph already in the summary: the summary.
  assert.equal(thinkingOf(reply({ thinking: '丙。\n\n甲。', extra: summary('甲。\n\n乙。\n\n丙。') }), MAIN), '甲。\n\n乙。\n\n丙。');
});

test('only cat replies carry it, and a reply without it leaves the field out', () => {
  assert.equal(mapMessage(reply({ thinking: '先看示例文件。' }), MAIN, cats)?.thinking, '先看示例文件。');
  assert.equal('thinking' in (mapMessage(reply(), MAIN, cats) ?? {}), false);
  const owner: UpstreamMessage = {
    id: 'msg_demo_0300', type: 'user', from: { kind: 'user', userId: 'default-user' }, catId: null,
    content: '示例问题', timestamp: 1795959990000, thinking: '不该出现',
  };
  assert.equal('thinking' in (mapMessage(owner, MAIN, cats) ?? {}), false);
});
