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
  'Views/FileChips.swift': ['fontSize', 'max(13, fontSize - 2)', 'rect.height * (letter.count > 1 ? 0.4 : 0.6)'],
  'Views/FilePreviewSheet.swift': ['fontSize'],
  'Views/MessageViews.swift': ['fontSize', 'fontSize * 0.42'],
  'Views/WorksTabView.swift': ['height * 0.18'],
  'Views/SelectableRun.swift': ['size', 'size * 0.42', 'fontSize'],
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

/** Where a font is given a size, on one line or several, whether it follows Dynamic Type (`size:`) or not (`fixedSize:`). */
const SIZED = /\.system\(\s*size:|[sS]ystemFont\(\s*ofSize:|\.custom\([^)]*?(?:size|fixedSize):|UIFont\(\s*(?:name|descriptor):[^)]*?size:|\.withSize\(/g;
/** The two caption styles, 12 and 11, as SwiftUI and UIKit write them; not a picture's own `caption`. */
const CAPTION = /(?:\bFont|\bTextStyle|[(,:?=]\s*|\breturn\s+)\.caption[12]?\b/g;

export function fixedSizes(source: string, drawn: string[] = []): string[] {
  const line = (index: number) => source.slice(0, index).split('\n').length;
  const sized = [...source.matchAll(SIZED)].map((call) => ({ index: call.index, size: sizeArgument(source.slice(call.index + call[0].length)) }));
  return [
    ...sized.filter(({ size }) => !drawn.includes(size)).map(({ index, size }) => ({ index, what: `size ${size}` })),
    ...[...source.matchAll(CAPTION)].map(({ index, 0: found }) => ({ index: index + found.indexOf('.caption'), what: 'a caption style is under 13' })),
  ].sort((a, b) => a.index - b.index).map(({ index, what }) => `${line(index)}: ${what}`);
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
  assert.deepEqual(fixedSizes('.font(\n  .system(\n    size: 11,\n    weight: .medium))'), ['2: size 11']);
  assert.deepEqual(fixedSizes('let f = Font.system(size: 11)'), ['1: size 11']);
  assert.deepEqual(fixedSizes('.font(.custom("Menlo", fixedSize: 10))\n.font(.custom("Menlo", size: 12, relativeTo: .body))'), ['1: size 10', '2: size 12']);
  assert.deepEqual(fixedSizes('UIFont(name: "Menlo", size: 10)\nfont.withSize(9)'), ['1: size 10', '2: size 9']);
  for (const caption of ['.font(Font.caption2)', '.font(small ? .caption : .body)', '.font(.system(.caption2, design: .monospaced))',
    'let f: Font = .caption', 'UIFont.preferredFont(forTextStyle: .caption1)', 'UIFont.TextStyle.caption2']) {
    assert.deepEqual(fixedSizes(caption), ['1: a caption style is under 13'], caption);
  }
  assert.deepEqual(fixedSizes('.accessibilityLabel(item.alt ?? item.caption ?? "")\nif let words = current.flatMap({ $0.caption ?? $0.alt }) {}'), []);
  assert.deepEqual(fixedSizes('.font(.footnote.weight(.medium))'), []);
  assert.deepEqual(fixedSizes('.font(.system(size: size * 0.42))', ['size * 0.42']), []);
});
