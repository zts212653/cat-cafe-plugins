import type { Shown } from '../src/page.ts';
import { close, copy, onFace, openThread } from './bridge.ts';
import { copyText as c } from './copy.ts';
import { $, button, does, enters, escape, page, press } from './dom.ts';
import { plaza } from './plaza.ts';

declare const shown: Shown;

function adding({ problem, home, friendId }: Extract<Shown, { page: 'add' }>): void {
  const ours = friendId
    ? `<hr><p class="label">${c.ourId}</p><div class="inline"><code>${friendId}</code>${button('copy', c.copyCard)}</div>`
    : '';
  page.className = 'window';
  page.innerHTML = `<h1>${c.add}</h1>${home ? '' : `<p>${c.setUp}</p>`}<label for="code">${c.theirId}</label><div class="inline"><input id="code" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" aria-describedby="wrong">${button('add', c.addAction, 'main')}</div><p id="wrong" class="wrong" role="alert">${escape(home && problem ? problem : '')}</p>${ours}`;
  const code = $<HTMLInputElement>('code');
  const go = $<HTMLButtonElement>('page').querySelector<HTMLButtonElement>('[data-act=add]') as HTMLButtonElement;
  const wrong = (text: string) => {
    $('wrong').textContent = text;
    code.toggleAttribute('aria-invalid', Boolean(text));
  };
  code.addEventListener('input', () => wrong(''));
  does.add = async () => {
    if (!code.value.trim() || go.disabled) return;
    Object.assign(go, { disabled: true, textContent: c.adding });
    const { ok, why, result } = await press('add', '', code.value);
    Object.assign(go, { disabled: false, textContent: c.addAction });
    if (!ok) return wrong((why && c.why[why]) || c.failed);
    return result && 'threadId' in result && result.threadId ? openThread(result.threadId) : close();
  };
  does.copy = async () => {
    await copy(c.invitation(home, friendId ?? ''));
    (page.querySelector('[data-act=copy]') as HTMLElement).textContent = c.copied;
  };
  enters.code = () => does.add?.('');
  code.focus();
}

function card({ id, name, cat, online, friendId, note, unasked }: Extract<Shown, { page: 'friend' }>): void {
  page.className = 'card';
  page.innerHTML = `<header><span class="stamp"><span><img id="face" alt="" hidden></span></span><div><b>${escape(name)}</b><span>${[escape(cat), online ? c.online : c.offline].filter(Boolean).join(' · ')}</span><code>${friendId}</code></div></header><label for="note"><span>${c.note}<span id="saved" role="status"></span></span><input id="note" maxlength="200" autocomplete="off" placeholder="${c.noteHint}" value="${escape(note)}"></label><div class="toggle"><label class="check"><input id="unasked" type="checkbox"${unasked ? ' checked' : ''} aria-describedby="unasked-hint unasked-wrong"><span>${c.unasked}</span></label><p id="unasked-hint" class="hint">${c.unaskedHint}</p><p id="unasked-wrong" class="wrong" role="alert"></p></div><div id="leave">${button('ask', c.remove, 'plain')}</div>`;
  onFace((src) => Object.assign($('face'), { src, hidden: false }));
  const field = $<HTMLInputElement>('note');
  field.addEventListener('change', async () => {
    const { ok } = await press('note', id, field.value);
    $('saved').textContent = ` · ${ok ? c.saved : c.failed}`;
  });
  enters.note = () => field.blur();
  const box = $<HTMLInputElement>('unasked');
  box.addEventListener('change', async () => {
    const next = box.checked;
    box.disabled = true;
    $('unasked-wrong').textContent = '';
    const { ok } = await press('unasked', id, next ? 'true' : '');
    box.disabled = false;
    if (!ok) {
      box.checked = !next;
      $('unasked-wrong').textContent = c.failed;
    }
  });
  leaving('remove', id, c.remove, c.removeAsk, c.removeYes);
}

/** What cannot be taken back is asked about first, right where it was pressed. */
function leaving(act: 'remove' | 'leave', id: string, label: string, sure: string, yes: string): void {
  const leave = $('leave');
  does.ask = () => {
    leave.innerHTML = `<p>${sure}</p>${button(act, yes, 'danger')}${button('stay', c.cancel)}`;
  };
  does.stay = () => {
    leave.innerHTML = button('ask', label, 'plain');
  };
  does[act] = async () => {
    const { ok } = await press(act, id);
    if (ok) return close();
    leave.insertAdjacentHTML('beforeend', `<p class="wrong" role="alert">${c.failed}</p>`);
  };
}

function group(now: Extract<Shown, { page: 'group' }>): void {
  const { id, name, cat, left, daily, asks, homes } = now;
  const [state, usual] = left === 0 ? [c.dozes(cat), c.dozesHint] : left === null ? [c.unlimited(cat), c.unlimitedHint] : [c.left(cat, left), c.leftHint];
  const hint = daily ? c.dailyHint(daily) : usual;
  const times = [['3', c.times(3)], ['10', c.times(10)], ['all', c.anyTimes], ['3 daily', c.daily(3)]].map(([value, label]) => `<button type="button" class="btn" data-act="treat" data-value="${value}">${label}</button>`).join('');
  const waiting = asks.toReversed().map((a) => `<li><span><b>${escape(a.who)}</b>${escape(a.text)}</span><button type="button" class="btn" data-act="answer" data-value="${a.id}">${c.answerOnce}</button></li>`).join('');
  const inside = [...homes, { name: c.ourHome, cats: [cat] }].map((h) => `<li><b>${escape(h.name)}</b>${escape(h.cats.join(c.comma))}</li>`).join('');
  page.className = 'card';
  page.innerHTML = `<header><div><b>${escape(name)}</b><span>${c.homes(homes.length + 1)}</span></div></header><section><p>${escape(state)}</p><span>${hint}</span><div class="times">${times}${left === 0 && !daily ? '' : button('nap', c.nap, 'plain')}</div><p id="wrong" class="wrong" role="alert"></p></section>${waiting && `<section><span>${c.waiting(escape(cat))}</span><ul>${waiting}</ul></section>`}<section><span>${c.inside}</span><ul class="homes">${inside}</ul></section><div id="leave">${button('ask', c.leave, 'plain')}</div>`;
  const change = async (act: string, about: string, value = '') => {
    const { ok, result } = await press(act, about, value);
    if (ok && result && 'page' in result) return result.page === 'group' ? group(result) : gone();
    $('wrong').textContent = c.failed;
  };
  does.treat = (value) => change('treat', id, value);
  does.nap = () => change('treat', id, '0');
  does.answer = async (ask) => {
    const { ok } = await press('answer', ask);
    if (ok) return group({ ...now, asks: asks.filter((a) => a.id !== ask) });
    $('wrong').textContent = c.noAnswer;
  };
  leaving('leave', id, c.leave, c.leaveAsk, c.leaveYes);
}

const gone = (group = true): void => {
  page.className = 'window';
  page.innerHTML = `<p>${group ? c.goneGroup : c.gone}</p>`;
};

if (shown.page === 'add') adding(shown);
else if (shown.page === 'friend') card(shown);
else if (shown.page === 'group') group(shown);
else if (shown.page === 'plaza') plaza(shown);
else gone(shown.group);

document.addEventListener('click', ({ target }) => {
  const { act, value = '' } = (target as Element).closest<HTMLElement>('[data-act]')?.dataset ?? {};
  if (act) void does[act]?.(value);
});
document.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (event.key === 'Enter') void enters[(event.target as HTMLElement).id]?.();
  if (event.key === 'Escape') void close();
});
