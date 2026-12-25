import type { Shown } from '../src/page.ts';
import type { Comment } from '../src/plaza.ts';
import type { Why } from '../src/refusal.ts';
import { close, post } from './bridge.ts';

export const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
export const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
export const button = (act: string, label: string, kind = '') => `<button type="button" class="btn ${kind}" data-act="${act}">${label}</button>`;

interface Done {
  ok: boolean;
  why?: Why;
  result?: { threadId?: string; friends?: boolean } | { comments: Comment[] } | Shown | null;
}
export const press = (act: string, id: string, value = '') => post<Done>('page/act', { act, id, value }).catch((): Done => ({ ok: false }));

export const page = $('page');
/** What a press on each button does; the window says which there are. */
export const does: Record<string, (value: string) => unknown> = { close };
export const enters: Record<string, () => unknown> = {};
