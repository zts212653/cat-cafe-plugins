/** The page has no network: everything it reads or does goes through the Host. */
const channel = 'clowder-plugin-ui/v1';
const nonce = window.name;
const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
let count = 0;

window.addEventListener('message', ({ source, data }) => {
  if (source !== parent || data?.channel !== channel || data.nonce !== nonce) return;
  if (data.type === 'theme') return wear(data.mode, data.tokens);
  if (data.type === 'face') return meet(data.src);
  const call = waiting.get(data.requestId);
  waiting.delete(data.requestId);
  if (data.error) call?.reject(new Error(data.error));
  else call?.resolve(data.result);
});
const say = (notice: Record<string, unknown>) => parent.postMessage({ channel, nonce, ...notice }, '*');
say({ type: 'ready' });
/** The window is as high as what is in it. */
new ResizeObserver(([page]) => page && say({ type: 'size', height: page.borderBoxSize[0]?.blockSize })).observe(document.getElementById('page') as HTMLElement);

let face = '';
let meet = (src: string): void => {
  face = src;
};
/** The Host knows how the friend looks. This page may not fetch his picture itself. */
export function onFace(show: (src: string) => void): void {
  meet = show;
  if (face) show(face);
}

function wear(mode: string, tokens: Record<string, string>) {
  const { dataset, style } = document.documentElement;
  dataset.theme = mode;
  for (const [name, value] of Object.entries(tokens ?? {})) style.setProperty(name, value);
}

function call(type: string, input: Record<string, unknown>): Promise<unknown> {
  const requestId = ++count;
  return new Promise((resolve, reject) => {
    waiting.set(requestId, { resolve, reject });
    parent.postMessage({ channel, nonce, requestId, type, ...input }, '*');
  });
}

export async function post<T>(path: string, body: unknown): Promise<T> {
  const answer = (await call('http', { request: { method: 'POST', path, body } })) as { status: number; body: T };
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status}`);
  return answer.body;
}

export const copy = (value: string) => call('clipboard.text', { value });
export const close = () => call('close', {});
/** The Host closes this window and shows the conversation. */
export const openThread = (threadId: string) => call('thread.open', { threadId });
