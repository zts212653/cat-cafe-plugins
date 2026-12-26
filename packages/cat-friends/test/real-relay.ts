import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { programIn } from '../src/air/release.ts';

/** Every test runs the program that people run. It is fetched once for all of them. */
export const PROGRAMS = join(tmpdir(), 'cat-friends-programs');

/** A relay of our own, which nobody else knows. */
export async function startRelay() {
  const [program, directory, port] = await Promise.all([programIn(PROGRAMS), mkdtemp(join(tmpdir(), 'cat-friends-relay-')), freePort()]);
  let child: ChildProcess;
  const relay = {
    url: `http://127.0.0.1:${port}`,
    async start() {
      child = spawn(program, ['relay', '--addr', `127.0.0.1:${port}`, '--rooms-dir', join(directory, 'rooms'), '--telemetry-dir', 'off'], {
        cwd: directory,
        env: { HOME: directory, PATH: '/usr/bin:/bin', DO_NOT_TRACK: '1' },
        stdio: 'ignore',
      });
      await until(() => fetch(relay.url).then(() => true, () => false));
    },
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once('close', () => resolve());
        child.kill('SIGKILL');
      }),
  };
  await relay.start();
  return relay;
}
export type Relay = Awaited<ReturnType<typeof startRelay>>;

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

export async function until(ready: () => unknown) {
  for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (await ready()) return;
  throw new Error('waited for something that never happened');
}
