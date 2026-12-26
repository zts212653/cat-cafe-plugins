import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const RELEASES = 'https://github.com/zts212653/clowder-ai/releases';
const SYSTEMS: Record<string, string> = { 'darwin/arm64': 'darwin_arm64', 'linux/x64': 'linux_amd64', 'linux/arm64': 'linux_arm64' };

/** The version of clowder-ai, unchanged and as its own project builds it, that this plugin was made with. A home may be further than that. */
export const VERSION = '2.1.1';

/** A preview, like 2.1.2-beta.2, comes before the release it leads to. */
const inOrder = (version: string) => (version.includes('-') ? version : `${version}-zz`);
export const isNewer = (one: string, other: string): boolean => inOrder(one).localeCompare(inOrder(other), 'en', { numeric: true }) > 0;

/** What their project has released last. Previews do not count there. */
export async function latest(wanted: AbortSignal): Promise<string> {
  const { headers } = await fetch(`${RELEASES}/latest`, { redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(30_000), wanted]) });
  const [, version] = /\/tag\/v(\d[\w.-]*)$/.exec(headers.get('location') ?? '') ?? [];
  if (!version) throw new Error('GitHub did not say which release is the latest');
  return version;
}

const has = (path: string) => access(path).then(
  () => true,
  () => false,
);

/** Where that program lies, fetched the first time. What does not match its published checksum is never unpacked. */
export async function programIn(directory: string, version: string, wanted?: AbortSignal): Promise<string> {
  const system = SYSTEMS[`${process.platform}/${process.arch}`];
  if (!system) throw new Error('这台电脑的系统还跑不了猫猫好友的后台程序');
  const place = join(directory, version);
  const program = join(place, 'clowder');
  if (await has(program)) return program;
  const name = `clowder_v${version}_${system}.tar.gz`;
  const [sums, packed] = await Promise.all(['checksums.txt', name].map((file) => fetched(`${RELEASES}/download/v${version}/${file}`, wanted)));
  const sum = sums?.toString('utf8').split('\n').find((line) => line.endsWith(`  ${name}`))?.split(' ')[0];
  if (!packed || !sum || createHash('sha256').update(packed).digest('hex') !== sum) throw new Error(`下载的 ${name} 和公布的校验和对不上`);
  await mkdir(directory, { recursive: true });
  // It appears under its name only when it is whole, so that a download cut short is simply done again.
  const half = await mkdtemp(join(directory, 'half-'));
  try {
    await writeFile(join(half, name), packed);
    await run('tar', ['-xzf', join(half, name), '-C', half, 'clowder']);
    await rm(join(half, name));
    await rename(half, place);
  } catch (error) {
    await rm(half, { recursive: true, force: true });
    if (!(await has(program))) throw error;
  }
  return program;
}

async function fetched(url: string, wanted?: AbortSignal): Promise<Buffer> {
  try {
    const answer = await fetch(url, { signal: AbortSignal.any([AbortSignal.timeout(10 * 60_000), ...(wanted ? [wanted] : [])]) });
    if (!answer.ok) throw new Error(`${answer.status}`);
    return Buffer.from(await answer.arrayBuffer());
  } catch (error) {
    throw new Error('下载不了后台程序，几分钟后会再试', { cause: error });
  }
}
