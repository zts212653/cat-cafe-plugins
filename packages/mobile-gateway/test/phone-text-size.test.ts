// The phone's words were set in points, most of them 11 to 13.5: too small to read, and the phone's own Text Size did
// nothing. Every text is one of iOS's text styles now: this keeps a size in points, and a style under 13, from coming back.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('../ios/CatCafe', import.meta.url));

/** Letters that are part of a drawing and grow with it, and the points `ReadingText` read from a text style. */
const DRAWN: Record<string, string[]> = {
  'Sky/SkyScene.swift': ['max(9, meR * 0.8)', 'max(8, r * 0.8)', 'size'],
  'Views/Components.swift': ['size * 0.42'],
  'Views/ConversationLists.swift': ['size * 0.36'],
  'Views/MessageViews.swift': ['fontSize', 'fontSize * 0.42'],
  'Views/WorksTabView.swift': ['height * 0.18'],
  'Views/SelectableTextView.swift': ['fontSize', 'max(13, fontSize - 1.5)'],
};

/** The size a font call is given, up to the comma or bracket that ends it. */
function sizeArgument(text: string): string {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    if ((text[i] === ')' || text[i] === ',') && depth === 0) return text.slice(0, i).trim();
    if (text[i] === ')') depth--;
  }
  return text.trim();
}

export function fixedSizes(source: string, drawn: string[] = []): string[] {
  const found: string[] = [];
  for (const [index, line] of source.split('\n').entries()) {
    for (const call of line.matchAll(/(?:\.system\(size:|[sS]ystemFont\(ofSize:|\.custom\([^)]*size:)\s*/g)) {
      const size = sizeArgument(line.slice(call.index + call[0].length));
      if (!drawn.includes(size)) found.push(`${index + 1}: size ${size}`);
    }
    if (/\.font\(\s*\.caption2?\b|\.system\(\s*\.caption2?\b|forTextStyle:\s*\.caption/.test(line)) found.push(`${index + 1}: a caption style is under 13`);
  }
  return found;
}

test('every text in the phone app follows the size he reads at', () => {
  const files = readdirSync(APP, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.swift'));
  assert.ok(files.length > 50, `only ${files.length} Swift files found`);
  const found = files.flatMap((f) => {
    const name = relative(APP, join(APP, f));
    return fixedSizes(readFileSync(join(APP, f), 'utf8'), DRAWN[name]).map((hit) => `${name}:${hit}`);
  });
  assert.deepEqual(found, [], 'use .body, .subheadline, .footnote or a .title style (CatCafe/TextSize.swift)');
});

test('the check sees a fixed size however it is written', () => {
  assert.deepEqual(fixedSizes('.font(.system(size: 12.5, weight: .medium))'), ['1: size 12.5']);
  assert.deepEqual(fixedSizes('let f = UIFont.systemFont(ofSize: 11)'), ['1: size 11']);
  assert.deepEqual(fixedSizes('a\n.font(on ? .body : .system(size: max(9, r * 0.8)))'), ['2: size max(9, r * 0.8)']);
  assert.deepEqual(fixedSizes('.font(.caption.weight(.semibold))'), ['1: a caption style is under 13']);
  assert.deepEqual(fixedSizes('.font(.footnote.weight(.medium))'), []);
  assert.deepEqual(fixedSizes('.font(.system(size: size * 0.42))', ['size * 0.42']), []);
});
