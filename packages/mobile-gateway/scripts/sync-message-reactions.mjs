// Rebuild the App's list of the emojis a cat's message can be stuck with from the host's own (cat-cafe
// packages/shared/src/types/message-reactions.ts), the one the desktop's picker shows: never written by hand here.
// The household cat emotes come from home-emotes.json (sync-home-emotes.mjs); catalogue stickers stay on the Mac.
// node scripts/sync-message-reactions.mjs <message-reactions.ts> [--check]
// The host file imports zod and its neighbours, so Node cannot load it as it is: it is parsed with the package's own
// TypeScript, and the two exported arrays are read as the compiler sees them (a commented-out old list is not one).
// Anything but a list of plain quoted strings, an empty slot included, is refused rather than guessed at.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const target = new URL('../ios/CatCafeKit/Sources/CatCafeKit/Resources/message-reactions.json', import.meta.url);

/** The initializers of the file's exported consts, by name. */
function exportedConsts(source) {
  const file = ts.createSourceFile('message-reactions.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = new Map();
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (!(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const d of statement.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.initializer) found.set(d.name.text, d.initializer);
    }
  }
  return found;
}

function listNamed(consts, name) {
  let node = consts.get(name);
  if (!node) throw new Error(`No exported const ${name} in that file`);
  // `[...] as const`, or the same in parentheses or with `satisfies`: the array inside.
  while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) node = node.expression;
  if (!ts.isArrayLiteralExpression(node)) throw new Error(`${name} is not a list written out in that file`);
  return node.elements.map((item, index) => {
    if (ts.isOmittedExpression(item)) throw new Error(`${name}: an empty slot at ${index}`);
    if (!ts.isStringLiteral(item) || !item.text) throw new Error(`${name}: ${item.getText()} is not a plain quoted string`);
    return item.text;
  });
}

export function tableFrom(source) {
  const consts = exportedConsts(source);
  const quick = listNamed(consts, 'MESSAGE_REACTION_QUICK_EMOJIS');
  const cats = listNamed(consts, 'MESSAGE_REACTION_CAT_EMOJIS');
  if (quick.length === 0 || cats.length === 0) throw new Error('An empty list of reaction emojis');
  const all = [...quick, ...cats];
  if (new Set(all).size !== all.length) throw new Error('An emoji is in both lists');
  return { source: 'cat-cafe packages/shared/src/types/message-reactions.ts', quick, cats };
}

const text = (table) => `${JSON.stringify(table, null, 2)}\n`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [source, flag] = process.argv.slice(2);
  if (!source) {
    console.error('usage: node scripts/sync-message-reactions.mjs <message-reactions.ts> [--check]');
    process.exit(2);
  }
  const wanted = text(tableFrom(readFileSync(source, 'utf8')));
  if (flag === '--check') {
    const held = readFileSync(target, 'utf8');
    if (held !== wanted) {
      console.error('message-reactions.json differs from the host lists: run without --check');
      process.exit(1);
    }
    console.log('message-reactions.json matches the host lists');
  } else {
    writeFileSync(target, wanted);
    const table = JSON.parse(wanted);
    console.log(`wrote ${table.quick.length} quick and ${table.cats.length} cat emojis`);
  }
}
