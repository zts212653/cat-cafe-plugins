// Rebuild the App's table of household cat emotes from the host's own (cat-cafe
// packages/shared/src/types/home-emotes.ts), the one the desktop draws from: the codes and ids are never written by
// hand here. The pictures stay on the Mac (GET /v1/emotes/<id>).
// node scripts/sync-home-emotes.mjs <home-emotes.ts> [--check]
// The host file has no imports, so Node reads it as it is (type stripping).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const target = new URL('../ios/CatCafeKit/Sources/CatCafeKit/Resources/home-emotes.json', import.meta.url);

export function tableFrom(host) {
  if (!Array.isArray(host.HOME_EMOTES) || host.HOME_EMOTES.length === 0) throw new Error('No HOME_EMOTES in that file');
  const emotes = host.HOME_EMOTES.map(({ id, name, code, enName, secret }) => {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw new Error(`Emote id the gateway would refuse: ${id}`);
    if (code !== `[${name}]`) throw new Error(`Emote ${id}: code ${code} is not [${name}]`);
    return { id, name, enName, ...(secret ? { secret: true } : {}) };
  });
  return { source: 'cat-cafe packages/shared/src/types/home-emotes.ts', emotes };
}

const text = (table) => `${JSON.stringify(table, null, 2)}\n`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [source, flag] = process.argv.slice(2);
  if (!source) {
    console.error('usage: node scripts/sync-home-emotes.mjs <home-emotes.ts> [--check]');
    process.exit(2);
  }
  const wanted = text(tableFrom(await import(pathToFileURL(resolve(source)).href)));
  if (flag === '--check') {
    const held = readFileSync(target, 'utf8');
    if (held !== wanted) {
      console.error('home-emotes.json differs from the host table: run without --check');
      process.exit(1);
    }
    console.log('home-emotes.json matches the host table');
  } else {
    writeFileSync(target, wanted);
    console.log(`wrote ${JSON.parse(wanted).emotes.length} emotes`);
  }
}
