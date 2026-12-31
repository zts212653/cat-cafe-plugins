import { type ChildProcess, spawn } from 'node:child_process';
import { chmod, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

type Log = (level: 'debug' | 'info' | 'warn' | 'error', message: string, fields?: Record<string, unknown>) => void;

/** macOS looks through a program that it has not run before, and takes seconds for it, or many when it is busy. */
const STARTS_WITHIN_MS = 60_000;
const ANSWERS_WITHIN_MS = 60_000;
/** With files it answers once they are across, there and back if need be. */
const CARRIES_WITHIN_MS = 5 * 60_000;

/** That program said no, or could not. `status` 0 if it did not even answer. */
export class AirError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }

  /** It says itself that nothing left: the friend is not there, someone else came into the room, or it asks its owner first. */
  get stayed(): boolean {
    return this.status === 409 || this.status === 202;
  }

  /** Nothing left either, and as it is it never will: files go up before anything is said. In words for the owner. */
  get spoiled(): string {
    const upload = /上传群文件失败|\/files\b/.test(this.message);
    if (this.status === 413 || (upload && this.message.includes('(413)'))) return '文件太大，中继不收';
    if (upload) return '文件没传上去';
    return this.status === 400 || this.status === 404 ? this.message : '';
  }
}

/** The one cat it knows how to run: he takes whatever he is given and says nothing. We read for ourselves what came in. */
const HARNESS = {
  schemaVersion: 1,
  id: 'ourcat',
  version: '1.0.0',
  name: 'Our cat',
  kind: 'cli-harness',
  catCafe: { nickname: 'Our cat' },
  binary: { name: 'ourcat' },
  runtime: { protocol: 'acp', args: ['acp'] },
};
const QUIET_CAT = `#!/bin/sh
[ "$1" = --version ] && { echo 1.0.0; exit; }
while IFS= read -r line; do
  case $line in
    *'"method":"initialize"'*) answer='{"protocolVersion":1,"agentCapabilities":{"loadSession":true},"authMethods":[]}' ;;
    *'"method":"session/new"'*) answer='{"sessionId":"quiet"}' ;;
    *'"method":"session/prompt"'*) answer='{"stopReason":"end_turn"}' ;;
    *) answer='{}' ;;
  esac
  case $line in *'"id":'*) id=\${line#*'"id":'}; printf '{"jsonrpc":"2.0","id":%s,"result":%s}\\n' "\${id%%[,\\}]*}" "$answer" ;; esac
done
`;
/** Stops that program when its standard input closes: however this process ends, it does not stay behind and go on receiving. */
const LEASH = 'exec 3<&0; "$@" & air=$!; (read -r _ <&3; kill $air) & wait $air';

/**
 * That program can also run the cats of whoever owns this computer, with their accounts, which it finds in his home and
 * in his keychain. It has no business with either: it sees nothing of his home but its own directory, and neither
 * finds nor starts any program but itself and the quiet cat. Its network stays open, for on macOS any limit on it also stops it from sending files.
 * What `file-read-data` forbids only `file-read-data` allows again: `file-read*` does not outweigh it, whatever the order.
 */
export const walls = (own: string, program: string, shelf?: string) => {
  const text = (path: string) => JSON.stringify(path);
  return `(version 1)
(allow default)
(deny process-exec*)
(allow process-exec* (literal ${text(program)}) (literal "/bin/sh") (literal "/bin/bash") (literal ${text(join(own, 'bin/ourcat'))}))
(deny file-read-data file-write* (subpath "/Users"))
(deny file-read* (subpath "/opt") (subpath "/usr/local"))
(deny file-write* (subpath "/"))
(allow file-read* file-read-data (subpath ${text(dirname(program))})${shelf ? ` (subpath ${text(shelf)})` : ''})
(allow file-read* file-read-data file-write* (subpath ${text(own)}) (subpath "/dev"))
`;
};

/** Runs that program inside its walls and with nothing of its owner's in its environment, until its standard input closes. */
export function launch(own: string, program: string, args: string[], shelf?: string): ChildProcess {
  const boxed = process.platform === 'darwin' ? ['/usr/bin/sandbox-exec', '-p', walls(own, program, shelf)] : [];
  return spawn('/bin/sh', ['-c', LEASH, 'air', ...boxed, program, ...args], {
    cwd: own,
    env: { PATH: `${join(own, 'bin')}:/usr/bin:/bin`, HOME: own, TMPDIR: own, DO_NOT_TRACK: '1', CLOWDER_DISABLE_AUTO_UPDATE: '1' },
    stdio: ['pipe', 'ignore', 'pipe'],
  });
}

/** clowder-ai running in the background, for as long as this object says so, and the way to talk to it. */
export class Air {
  readonly #log: Log;
  #child: ChildProcess | null = null;
  #url = '';
  #listening: AbortController | null = null;
  /** Something happened there: anything at all. */
  onNews: () => void = () => {};
  /** It ended without being told to. */
  onEnd: () => void = () => {};

  constructor(log: Log) {
    this.#log = log;
  }

  get running(): boolean {
    return this.#child !== null;
  }

  /** `directory` holds everything it knows, and is all it can write to. On `shelf` lies what it is to send, for it to read. */
  async start(program: string, directory: string, shelf?: string): Promise<void> {
    await mkdir(join(directory, 'data/plugins/ourcat'), { recursive: true });
    await mkdir(join(directory, 'bin'), { recursive: true });
    if (shelf) await mkdir(shelf, { recursive: true, mode: 0o700 });
    const [own, itself, files] = await Promise.all([realpath(directory), realpath(program), shelf && realpath(shelf)]);
    await writeFile(join(own, 'data/plugins/ourcat/clowder-plugin.json'), JSON.stringify(HARNESS));
    await writeFile(join(own, 'bin/ourcat'), QUIET_CAT);
    await chmod(join(own, 'bin/ourcat'), 0o755);
    // It takes a port itself, and says which. One that we had found free could be somebody else's by the time it gets there.
    const child = launch(own, itself, ['serve', '--addr', '127.0.0.1:0', '--data', join(own, 'data/clowder.db')], files);
    let last = '';
    this.#url = '';
    child.stderr?.on('data', (piece) => {
      const said = last + piece;
      last = said.slice(-2000);
      if (this.#url || this.#child !== child) return;
      const [, at] = /listening on (http:\/\/127\.0\.0\.1:\d+)\s/.exec(said) ?? [];
      if (at) this.#url = `${at}/api/v1`;
    });
    child.once('error', (error) => (last += String(error)));
    const ended = new Promise<void>((resolve) => child.once('close', () => resolve()));
    this.#child = child;
    void ended.then(() => {
      if (this.#child !== child) return;
      this.#child = null;
      this.#listening?.abort();
      this.#log('warn', 'cat friends: the program behind it ended', { said: last });
      this.onEnd();
    });
    for (const end = Date.now() + STARTS_WITHIN_MS; ; await new Promise((resolve) => setTimeout(resolve, 50))) {
      if (this.#child !== child) throw new Error('后台程序没能启动');
      if (this.#url && (await this.get('/health').then(() => true, () => false))) break;
      if (Date.now() < end) continue;
      await this.stop();
      throw new Error(this.#url ? '后台程序启动太久没有回应' : '后台程序没说它用了哪个端口');
    }
    this.#listening = new AbortController();
    void this.#listen(this.#listening.signal);
  }

  async stop(): Promise<void> {
    const child = this.#child;
    this.#child = null;
    this.#listening?.abort();
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const ended = new Promise((resolve) => child.once('close', resolve));
    child.stdin?.end();
    await ended;
  }

  /** Whoever listens need not know what happened, so a gap only matters until the next piece of news. */
  async #listen(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        const { body } = await fetch(`${this.#url}/events`, { signal });
        const decoder = new TextDecoder();
        for await (const piece of body as unknown as AsyncIterable<Uint8Array>) if (decoder.decode(piece, { stream: true }).includes('data:')) this.onNews();
      } catch {
        // It is on its way out, or restarting the stream is all there is to do.
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  async #ask(method: string, path: string, body?: unknown, within = ANSWERS_WITHIN_MS): Promise<Response> {
    if (!this.#child) throw new AirError(0, '后台程序没在运行');
    const answer = await fetch(this.#url + path, {
      method,
      signal: AbortSignal.timeout(within),
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    }).catch((error) => {
      throw new AirError(0, String(error));
    });
    // 202: it wants a yes from its owner first, whom nobody asks there. Nothing was done.
    if (answer.ok && answer.status !== 202) return answer;
    const said = (await answer.json().catch(() => null)) as { error?: string } | null;
    throw new AirError(answer.status, said?.error ?? `${answer.status}`);
  }

  async #json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const carries = body instanceof Object && 'filePaths' in body;
    const text = await (await this.#ask(method, path, body, carries ? CARRIES_WITHIN_MS : ANSWERS_WITHIN_MS)).text();
    return (text ? JSON.parse(text) : null) as T;
  }

  get<T>(path: string): Promise<T> {
    return this.#json('GET', path);
  }
  post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.#json('POST', path, body);
  }
  put<T>(path: string, body: unknown): Promise<T> {
    return this.#json('PUT', path, body);
  }
  patch<T>(path: string, body: unknown): Promise<T> {
    return this.#json('PATCH', path, body);
  }
  delete(path: string): Promise<unknown> {
    return this.#json('DELETE', path);
  }
  /** `path` as that program gives it with a file, from its root on. */
  async file(path: string): Promise<Buffer> {
    if (!path.startsWith('/api/v1/')) throw new Error('not an address of a file');
    return Buffer.from(await (await this.#ask('GET', path.slice('/api/v1'.length), undefined, CARRIES_WITHIN_MS)).arrayBuffer());
  }
}
