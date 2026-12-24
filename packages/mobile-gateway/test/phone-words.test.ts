// The phone was half in English: some pages followed its inbox switch, some the iPhone's language, and most words had no
// English at all. Every Chinese string written into the app has its English in one catalog now: this keeps it whole.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STATUS_TEXT, TOOL_TEXT } from '../src/model/status.js';

const IOS = fileURLToPath(new URL('../ios', import.meta.url));
const read = (path: string) => readFileSync(join(IOS, path), 'utf8');

/** Not the app's own words: what goes into a message or a record, what is read out of one, and the gateway's phrase. */
const DATA = [
  '> 「\u0001 · 第 \u0001 版」\u0001\\n\\n',
  '在手机上停下了这件事',
  '目标',
  '来源',
  '在干活',
  'M月d日 HH:mm',
  '中文',
];

/** The string literals of a Swift file outside its comments, each `\(…)` as one mark. */
export function literals(source: string): string[] {
  const found: string[] = [];
  const readString = (from: number): number => {
    let text = '';
    for (let i = from; i < source.length; i++) {
      if (source[i] === '"' || source[i] === '\n') {
        found.push(text);
        return i + 1;
      }
      if (source.startsWith('\\(', i)) {
        i = readCode(i + 2, true) - 1;
        text += '\u0001';
      } else if (source[i] === '\\') text += source[i]! + source[++i]!;
      else text += source[i];
    }
    return source.length;
  };
  const readCode = (from: number, inside: boolean): number => {
    let depth = 0;
    for (let i = from; i < source.length; ) {
      if (source.startsWith('//', i)) i = (source.indexOf('\n', i) + 1 || source.length + 1) - 1;
      else if (source[i] === '"') i = readString(i + 1);
      else {
        if (source[i] === '(') depth++;
        if (source[i] === ')' && depth-- === 0 && inside) return i + 1;
        i++;
      }
    }
    return source.length;
  };
  readCode(0, false);
  return found;
}

test('every Chinese string of the phone app has its English', () => {
  const catalog = JSON.parse(read('CatCafe/Localizable.xcstrings')).strings as Record<string, { localizations?: { en?: unknown } }>;
  const inEnglish = new Set(Object.keys(catalog).filter((key) => catalog[key]!.localizations?.en).map((key) => key.replace(/%(?:lld|@)/g, '\u0001')));
  const files = readdirSync(join(IOS, 'CatCafe'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.swift'));
  assert.ok(files.length > 50, `only ${files.length} Swift files found`);
  const missing = files.flatMap((file) =>
    literals(read(join('CatCafe', file)))
      .filter((text) => /[\u4e00-\u9fff]/.test(text) && !inEnglish.has(text) && !DATA.includes(text))
      .map((text) => `${file}: ${text.replaceAll('\u0001', '…')}`));
  assert.deepEqual(missing, [], 'write it as Text("…") or String(ui: "…"), and its English in CatCafe/Localizable.xcstrings');
});

test("the phone and the watch have English for each of the gateway's phrases", () => {
  const words = read('CatCafeKit/Sources/CatCafeKit/StatusWords.swift');
  for (const key of [...Object.keys(STATUS_TEXT), ...TOOL_TEXT.map(([, key]) => key)]) assert.ok(words.includes(`"${key}": "`), key);
});

test('the check reads a string as the app looks it up', () => {
  assert.deepEqual(literals('Text("已发给「\\(a(b, "对话"))」") // "注释"\nlet x = "好"'), ['对话', '已发给「\u0001」', '好']);
});
