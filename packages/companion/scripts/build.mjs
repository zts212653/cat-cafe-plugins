import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, cp, rm, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from '@clowder-ai/plugin-contract';

const root = new URL('../', import.meta.url);
const renderer = new URL('renderer/', root);
await rm(renderer, { recursive: true, force: true });
await mkdir(renderer, { recursive: true });
await cp(new URL('src/', root), renderer, { recursive: true });

// Copy single-source @clowder-ai/living-cat pure browser modules into renderer/living-world/room/living-cat/
// so both living-world/*.mjs (`./room/living-cat/index.mjs`) and living-world/room/*.mjs (`./living-cat/index.mjs`)
// keep strictly relative `./` imports inside the closed static asset graph.
const livingCatEntry = fileURLToPath(import.meta.resolve('@clowder-ai/living-cat'));
const livingCatSrcDir = dirname(livingCatEntry);
const livingCatDest = new URL('living-world/room/living-cat/', renderer);
await mkdir(livingCatDest, { recursive: true });
for (const name of await readdir(livingCatSrcDir)) {
  if (!name.endsWith('.mjs')) continue;
  const source = await readFile(join(livingCatSrcDir, name), 'utf8');
  if (/\bfetch\s*\(|node:|https?:\/\/|\/Users\/|localStorage|sessionStorage/u.test(source)) {
    throw new Error(`@clowder-ai/living-cat/${name} gained forbidden runtime dependency; audit before copying into renderer`);
  }
  await writeFile(new URL(name, livingCatDest), source);
}

// Generate single-source renderer/frames.css from @clowder-ai/living-cat/src/frames.css
// and verify every frame border artwork matches assets/skins/frames/ byte-for-byte.
const sharedFramesCss = await readFile(join(livingCatSrcDir, 'frames.css'), 'utf8');
await writeFile(new URL('frames.css', renderer), sharedFramesCss.replaceAll('url("./frames/', 'url("./skins/frames/'));
const sharedFramesDir = join(livingCatSrcDir, 'frames');
for (const name of await readdir(sharedFramesDir)) {
  if (!name.endsWith('.webp')) continue;
  const sharedBytes = await readFile(join(sharedFramesDir, name));
  const companionBytes = await readFile(new URL(`assets/skins/frames/${name}`, root));
  if (!sharedBytes.equals(companionBytes)) {
    throw new Error(`Frame asset drift between @clowder-ai/living-cat/src/frames/${name} and packages/companion/assets/skins/frames/${name}`);
  }
}

// Rewrite '@clowder-ai/living-cat' workspace specifier inside renderer to local ./ paths.
for (const [dir, replacement] of [
  ['living-world/', './room/living-cat/index.mjs'],
  ['living-world/room/', './living-cat/index.mjs'],
]) {
  const dirUrl = new URL(dir, renderer);
  for (const name of await readdir(dirUrl)) {
    if (!name.endsWith('.mjs')) continue;
    const fileUrl = new URL(name, dirUrl);
    const source = await readFile(fileUrl, 'utf8');
    if (source.includes('@clowder-ai/living-cat')) {
      const rewritten = source.replaceAll("'@clowder-ai/living-cat'", `'${replacement}'`).replaceAll('"@clowder-ai/living-cat"', `"${replacement}"`);
      await writeFile(fileUrl, rewritten);
    }
  }
}

await cp(new URL('assets/skins/', root), new URL('skins/', renderer), { recursive: true });
// livingBody: each cat's world data travels as a module beside its atlases (the static surface admits no fetch: connect-src 'none').
for (const skin of ['xianxian-director', 'xianxian-base', 'yanyan', 'naigai']) {
  const livingWorld = new URL(`skins/${skin}/`, renderer);
  const worldText = (await readFile(new URL('world.json', livingWorld), 'utf8')).trim();
  JSON.parse(worldText);   // the JSON text itself is the module's literal, so every number (-0 included) is kept as built
  await writeFile(new URL('world.mjs', livingWorld), `// Built by scripts/build.mjs from assets/skins/${skin}/world.json.\nexport default ${worldText};\n`);
  await rm(new URL('world.json', livingWorld));
}
const client = await readFile(fileURLToPath(import.meta.resolve('@clowder-ai/plugin-sdk/companion')), 'utf8');
if (/\b(?:import|require)\s*\(/u.test(client) || /\bfrom\s*['"]/u.test(client)) throw new Error('Companion browser client gained runtime imports; audit its dependency closure');
await writeFile(new URL('client.mjs', renderer), client.replace(/\/\/# sourceMappingURL=.*$/mu, ''));
const pkg = JSON.parse(await readFile(new URL('package.json', root)));
const sri = bytes => `sha256-${createHash('sha256').update(bytes).digest('base64')}`;
// JSON is valid YAML. The tracked declaration is also readable before a build.
const manifest = JSON.parse(await readFile(new URL('plugin.yaml', root), 'utf8'));
manifest.version = pkg.version;
const window = manifest.contributions.find(contribution => contribution.type === 'desktop-window' && contribution.id === 'companion');
window.surface.integrity = sri(await readFile(new URL(window.surface.entrypoint, root)));
// livingBody: the body page beside the surface; the Host verifies its entry bytes the same way.
if (window.body) window.body.integrity = sri(await readFile(new URL(window.body.entrypoint, root)));
const validation = validateManifest(manifest);
if (!validation.valid) throw new Error(JSON.stringify(validation.errors));
// Refresh derived coordinates and emit the same declaration for module consumers.
const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
await writeFile(new URL('manifest.json', root), serialized);
await writeFile(new URL('plugin.yaml', root), serialized);
