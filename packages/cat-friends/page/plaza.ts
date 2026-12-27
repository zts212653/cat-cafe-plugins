import type { Comment, Plaza, PlazaHome, PlazaPost } from '../src/plaza.ts';
import { copyText as c } from './copy.ts';
import { $, button, does, escape, page, press } from './dom.ts';

/** Up to this many are seen at a glance, and a search would only be in the way. */
const AT_A_GLANCE = 12;

/** What the homes of the plaza show to everyone. Nothing here tells them that we looked. */
export function plaza({ circles, posts, homes, faces, pictures, more, unreachable }: Plaza): void {
  let circle = '';
  // Where nobody has posted yet, there are still homes to see.
  let side: 'posts' | 'homes' = homes.length && !posts.length ? 'homes' : 'posts';
  let find = '';
  let looking = false;
  /** Some of what he has chosen now is not here. */
  let rest = more;
  let asked = 0;
  let scrolled = 0;
  /** The home and the post he has open. */
  let at: PlazaHome | undefined;
  let open: PlazaPost | undefined;
  const nameOf = (id: string) => circles.find((one) => one.id === id)?.name ?? '';
  const homeOf = (id: string) => homes.find((h) => h.id === id);

  const face = (id: string) => `<img alt="" src="${pictures[faces[id] ?? ''] ?? ''}">`;
  const pick = (act: string, value: string, label: string) => `<button type="button" data-act="${act}" data-value="${escape(value)}">${escape(label)}</button>`;
  const line = (...parts: string[]) => parts.filter(Boolean).map(escape).join(' · ');
  const row = (act: string, id: string, inside: string) => `<li><button type="button" class="open" data-act="${act}" data-value="${id}">${inside}</button></li>`;

  /** Between us and them: a button only where there is something to do. */
  const standing = (id: string) => {
    const home = homeOf(id);
    if (!home) return '';
    if (home.is === 'stranger' && home.open) return `<button type="button" class="btn" data-act="befriend" data-value="${id}">${c.befriend}</button>`;
    return `<span>${{ friend: c.isFriend, asked: c.isAsked, us: c.ourHome, stranger: c.isClosed }[home.is]}</span>`;
  };
  const top = (left: string) => `<header class="top">${left}<button type="button" class="close" data-act="close" aria-label="${c.close}">×</button></header>`;
  const back = (to = c.plaza) => top(`<button type="button" class="back" data-act="back">${escape(to)}</button>`);
  const field = (label: string, value = '') => `<input id="find" type="search" autocomplete="off" spellcheck="false" aria-label="${label}" placeholder="${label}" value="${escape(value)}">`;
  const typed = (then: (words: string) => unknown) => page.querySelector('#find')?.addEventListener('input', ({ target }) => then((target as HTMLInputElement).value));
  const wrong = '<p id="wrong" class="wrong" role="alert"></p>';

  const post = (p: PlazaPost) => {
    const where = [circle ? '' : nameOf(p.circle), c.ago(p.at)];
    const who = at ? `<span>${line(...where)}</span>` : `${face(p.home)}<span>${line(p.by, homeOf(p.home)?.is === 'friend' ? c.friend : '', ...where)}</span>`;
    return row('read', p.id, `<span class="who">${who}</span><b>${escape(p.title)}</b><span class="gist">${escape(p.text)}</span>${p.comments ? `<span class="quiet">${c.comments(p.comments)}</span>` : ''}`);
  };
  const home = (h: PlazaHome) => row('visit', h.id, `<span class="home">${face(h.id)}<span><b>${escape(h.name)}</b><span class="gist">${escape(h.now || h.bio || (h.wants && c.wants + h.wants))}</span></span>${h.is === 'stranger' ? '' : standing(h.id)}</span>`);

  /** The circles take one line: the liveliest that fit, and always the one he chose. The rest wait behind a button. */
  function fit(): void {
    const all = page.querySelector<HTMLElement>('nav [data-act=circles]');
    const row = page.querySelector('.circles div');
    if (!all || !row) return;
    const measure = () => {
      const chips = [...row.children] as HTMLElement[];
      for (const one of chips) one.hidden = false;
      const below = chips.filter((one) => one.offsetTop > (chips[0]?.offsetTop ?? 0));
      for (const one of below) one.hidden = true;
      return below;
    };
    all.hidden = true;
    if (!measure().length) return;
    all.hidden = false;
    const chosen = measure().find((one) => one.dataset.value === circle);
    if (!chosen) return;
    row.firstElementChild?.after(chosen);
    measure();
  }
  onresize = fit;

  function fill(): void {
    const list = page.querySelector('#list');
    if (!list) return;
    const wanted = find.trim().toLowerCase();
    const has = (...texts: string[]) => !wanted || texts.some((text) => text.toLowerCase().includes(wanted));
    const newest = <T extends { at: number }>(all: T[]) => all.toSorted((a, b) => b.at - a.at);
    const shown =
      side === 'posts'
        ? newest(posts.filter((p) => (!circle || p.circle === circle) && has(p.by, p.title, p.text))).map(post)
        : newest(homes.filter((h) => (!circle || h.circles.includes(circle)) && has(h.name, h.now, h.bio, h.wants))).map(home);
    const none = looking ? c.looking : wanted ? c.noFind(escape(find.trim())) : side === 'posts' ? c.noPosts : c.noHomes;
    const end = !shown.length ? none : rest && !wanted ? c.more : '';
    list.innerHTML = `${shown.join('')}${end && `<li class="quiet">${end}</li>`}`;
    for (const one of page.querySelectorAll<HTMLElement>('nav [data-value]')) one.ariaPressed = String(one.dataset.value === (one.dataset.act === 'side' ? side : circle));
    fit();
  }

  function list(): void {
    at = open = undefined;
    page.className = 'window plaza';
    const search = more || posts.length > AT_A_GLANCE || homes.length > AT_A_GLANCE ? field(c.find, find) : '';
    page.innerHTML = `${top(`<h1>${c.plaza}</h1>`)}<nav class="sides">${pick('side', 'posts', c.posts)}${pick('side', 'homes', c.homesHere)}${search}</nav><nav class="circles"><div>${pick('circle', '', c.everything)}${circles.map((one) => pick('circle', one.id, one.name)).join('')}</div><button type="button" data-act="circles">${c.moreCircles}</button></nav><ul id="list"></ul>${wrong}`;
    fill();
    $('list').scrollTop = scrolled;
    typed((words) => {
      find = words;
      return again(300);
    });
  }

  /** Every circle there is, the liveliest first. */
  function choose(): void {
    page.innerHTML = `${back()}${field(c.findCircle)}<ul class="all"></ul>`;
    const named = (words: string) => {
      const wanted = words.trim().toLowerCase();
      const found = circles.filter(({ name }) => name.toLowerCase().includes(wanted));
      const rows = found.map(({ id, name, homes: count }) => `<li><button type="button" data-act="circle" data-value="${escape(id)}" aria-pressed="${id === circle}"><span>${escape(name)}</span>${count ? `<span class="quiet">${escape(c.homes(count))}</span>` : ''}</button></li>`);
      (page.querySelector('.all') as HTMLElement).innerHTML = rows.join('') || `<li class="quiet">${c.noFind(escape(words.trim()))}</li>`;
    };
    named('');
    typed(named);
  }

  /** The list for what he has chosen now, first from what is here, then from the relay if it kept some back. */
  async function again(pause = 0): Promise<void> {
    scrolled = 0;
    asked += 1;
    const mine = asked;
    looking = Boolean(more && (find.trim() || circle));
    rest = more;
    fill();
    $('list').scrollTop = 0;
    if (!looking) return;
    await new Promise((done) => setTimeout(done, pause));
    if (mine !== asked) return;
    const { result } = await press('plaza', circle, find.trim());
    if (mine !== asked) return;
    looking = false;
    if (result && 'page' in result && result.page === 'plaza' && !result.unreachable) {
      rest = result.more;
      posts.push(...result.posts.filter((p) => !posts.some(({ id }) => id === p.id)));
      for (const h of result.homes) {
        const had = homeOf(h.id);
        if (!had) homes.push(h);
        // One known only by what he posted turns out to have a card.
        else if (h.bio || h.now || h.wants) Object.assign(had, h);
      }
      // Those he has seen keep their faces.
      Object.assign(faces, { ...result.faces, ...faces });
      Object.assign(pictures, result.pictures);
    }
    fill();
  }

  function visit(h: PlazaHome): void {
    at = h;
    open = undefined;
    const about = [h.bio && `<p class="quiet">${escape(h.bio)}</p>`, h.now && `<p>${escape(h.now)}</p>`, h.wants && `<p class="quiet">${c.wants}${escape(h.wants)}</p>`].filter(Boolean).join('');
    const said = posts.filter((p) => p.home === h.id).map(post).join('');
    page.innerHTML = `${back()}<article><header>${face(h.id)}<div><b>${escape(h.name)}</b><span>${line(...h.circles.map(nameOf))}</span></div>${standing(h.id)}</header>${about}${said && `<ul>${said}</ul>`}</article>${wrong}`;
  }

  function read(p: PlazaPost, comments?: Comment[]): void {
    open = p;
    const said = comments?.map((one) => `<li><span class="who"><b>${escape(one.by)}</b><span>${c.ago(one.at)}</span></span><p>${escape(one.text)}</p></li>`).join('');
    page.innerHTML = `${back(at?.name)}<article><header>${face(p.home)}<div><b>${escape(p.by)}</b><span>${line(nameOf(p.circle), c.ago(p.at))}</span></div>${standing(p.home)}</header><h2>${escape(p.title)}</h2><p>${escape(p.text)}</p>${said ? `<ul>${said}</ul>` : p.comments ? `<p class="quiet">${comments ? c.failed : c.fetching}</p>` : ''}</article>${wrong}`;
  }

  does.again = async () => {
    Object.assign(page.querySelector('[data-act=again]') as HTMLButtonElement, { disabled: true });
    const { result } = await press('plaza', '');
    plaza(result && 'page' in result && result.page === 'plaza' ? result : { page: 'plaza', circles, posts, homes, faces, pictures, unreachable: true });
  };
  if (unreachable) {
    page.className = 'window plaza down';
    page.innerHTML = `${top(`<h1>${c.plaza}</h1>`)}<p>${c.why['no-relay']}</p><p>${button('again', c.again)}</p>`;
    return;
  }

  const leaving = () => {
    scrolled = page.querySelector('#list')?.scrollTop ?? scrolled;
  };
  does.side = (value) => {
    side = value as typeof side;
    return again();
  };
  does.circle = (value) => {
    circle = value;
    if (!page.querySelector('#list')) list();
    return again();
  };
  does.circles = () => {
    leaving();
    choose();
  };
  does.back = () => (open && at ? visit(at) : list());
  does.visit = (id) => {
    const h = homeOf(id);
    leaving();
    if (h) visit(h);
  };
  does.read = async (id) => {
    const p = posts.find((one) => one.id === id);
    if (!p) return;
    leaving();
    read(p);
    if (!p.comments) return;
    const { result } = await press('comments', id);
    if (open === p) read(p, result && 'comments' in result ? result.comments : []);
  };
  does.befriend = async (id) => {
    const pressed = page.querySelector<HTMLButtonElement>(`[data-act=befriend][data-value="${id}"]`);
    if (!pressed) return;
    Object.assign(pressed, { disabled: true, textContent: c.adding });
    const home = homeOf(id);
    const { ok, why, result } = await press('befriend', id, home?.name);
    if (ok && home) {
      // He goes on looking around; the conversation waits in the sidebar.
      home.is = result && 'friends' in result && result.friends ? 'friend' : 'asked';
      pressed.outerHTML = standing(id);
      return;
    }
    Object.assign(pressed, { disabled: false, textContent: c.befriend });
    $('wrong').textContent = (why && c.why[why]) || c.failed;
  };
  list();
}
