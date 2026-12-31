import { type ChildProcess, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { programIn, VERSION } from '../src/air/release.ts';
import { newPlace, PROGRAMS } from './place.ts';

/** A relay of our own, which nobody else knows. */
export async function startRelay() {
  const [program, directory] = await Promise.all([programIn(PROGRAMS, VERSION), newPlace()]);
  let port = 0;
  let child: ChildProcess;
  const relay = {
    get url() {
      return `http://127.0.0.1:${port}`;
    },
    async start() {
      child = spawn(program, ['relay', '--addr', `127.0.0.1:${port}`, '--rooms-dir', join(directory, 'rooms'), '--telemetry-dir', 'off'], {
        cwd: directory,
        env: { HOME: directory, PATH: '/usr/bin:/bin', DO_NOT_TRACK: '1' },
        stdio: 'ignore',
      });
      await until(() => child.exitCode !== null || fetch(relay.url).then(() => true, () => false));
      return child.exitCode === null;
    },
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once('close', () => resolve());
        child.kill('SIGKILL');
      }),
  };
  // Somebody else may take the port just before it gets there.
  do port = await freePort();
  while (!(await relay.start()));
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
