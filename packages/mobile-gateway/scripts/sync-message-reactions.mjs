// Rebuild the App's list of the emojis a cat's message can be stuck with from the host's own (cat-cafe
// packages/shared/src/types/message-reactions.ts), the one the desktop's picker shows: never written by hand here.
// The household cat emotes come from home-emotes.json (sync-home-emotes.mjs); catalogue stickers stay on the Mac.
// node scripts/sync-message-reactions.mjs <message-reactions.ts> [--check]
// The host file imports zod and its neighbours, so Node cannot load it as it is: the two lists are read from its text,
// and anything but a plain list of quoted strings is refused rather than guessed at.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const target = new URL('../ios/CatCafeKit/Sources/CatCafeKit/Resources/message-reactions.json', import.meta.url);

function listNamed(source, name) {
  const found = source.match(new RegExp(`export const ${name} = \\[([^\\]]*)\\] as const;`));
  if (!found) throw new Error(`No ${name} = [...] as const in that file`);
  const items = found[1].split(',').map((part) => part.trim()).filter(Boolean);
  return items.map((item) => {
    const quoted = item.match(/^'([^'\\]+)'$/);
    if (!quoted) throw new Error(`${name}: ${item} is not a plain quoted string`);
    return quoted[1];
  });
}

export function tableFrom(source) {
  const quick = listNamed(source, 'MESSAGE_REACTION_QUICK_EMOJIS');
  const cats = listNamed(source, 'MESSAGE_REACTION_CAT_EMOJIS');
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
