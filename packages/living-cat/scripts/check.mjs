import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

for (const directory of ['src', 'scripts', 'test']) {
  for (const name of await readdir(new URL(`../${directory}/`, import.meta.url))) {
    if (!name.endsWith('.mjs')) continue;
    const file = new URL(`../${directory}/${name}`, import.meta.url);
    const result = spawnSync(process.execPath, ['--check', fileURLToPath(file)], { stdio: 'inherit' });
    if (result.status !== 0) process.exit(result.status ?? 1);
    if (directory === 'src') {
      const source = await readFile(file, 'utf8');
      if (/\bfetch\s*\(|node:|https?:\/\/|\/Users\/|localStorage|sessionStorage/u.test(source)) {
        console.error(`${directory}/${name}: forbidden runtime dependency in pure browser living-cat module`);
        process.exit(1);
      }
      for (const [, ref] of source.matchAll(/\bfrom ['"]([^'"]+)['"]/g)) {
        if (!ref.startsWith('./')) {
          console.error(`${directory}/${name}: only relative ./ imports are allowed (found ${ref})`);
          process.exit(1);
        }
      }
    }
  }
}
