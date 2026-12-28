/** What the owner puts to his words on a cat's card (12-28: 「你这里得支持贴图片，也得支持传附件」): pasted, or chosen in the system's own window.
 * It goes to the Host as soon as it is on the card, in pieces the pipe can carry (`gang.file`), so that sending is only sending. */
export const MOST = 5;
const FILE_MOST = 10 * 1024 * 1024; // what the conversation takes in one file
const PIECE = 1_050_000; // bytes, 1.4 million as base64
/** What the conversation knows by its kind; anything else goes as a plain file under its own name. */
const KNOWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'text/plain', 'text/markdown', 'text/csv', 'text/html',
  'application/json', 'application/zip', 'application/gzip', 'application/x-tar', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4',
  'video/mp4', 'video/webm', 'video/quicktime']);
const kindOf = file => (KNOWN.has(file.type) ? file.type : 'application/octet-stream');
/** A name, never a path, as the Host takes it. */
const nameOf = file => [...file.name.replace(/[/\\\u0000-\u001f\u007f]+/gu, '-')].slice(-200).join('') || 'file';

async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export class GangFiles {
  /** request: to the Host; say(text): under the card; changed(): it is higher or lower now */
  constructor({ document, request, say, changed, uuid = () => crypto.randomUUID() }) {
    Object.assign(this, { document, request, say, changed, uuid, list: [] });
    const $ = id => document.getElementById(id);
    this.row = $('gang-files');
    this.input = $('gang-file-input');
    $('gang-attach').onclick = async () => {
      // first the Host: the system's window takes the focus at once, and a card that has lost it without this is put away
      await request({ kind: 'gang.pick', open: true }).catch(() => undefined);
      this.input.click();
    };
    const chosen = () => void request({ kind: 'gang.pick', open: false }).catch(() => undefined);
    this.input.onchange = () => { chosen(); this.add(this.input.files); this.input.value = ''; };
    this.input.oncancel = chosen;
    // anywhere on the card; the words of a paste without a file are the input's own
    $('gang-card').addEventListener('paste', event => {
      if (!event.clipboardData?.files.length) return;
      event.preventDefault();
      this.add(event.clipboardData.files);
    });
  }

  get size() { return this.list.length; }

  add(files) {
    for (const file of [...files]) {
      if (this.list.length >= MOST) { this.say(`Up to ${MOST} at a time.`); break; }
      if (!file.size || file.size > FILE_MOST) { this.say(file.size ? `${nameOf(file)} is over 10 MB.` : `${nameOf(file)} is empty.`); continue; }
      const one = { file, name: nameOf(file), mediaType: kindOf(file) };
      this.list.push(one);
      one.el = this.draw(one);
      this.row.append(one.el);
      this.bring(one);
    }
    this.shown();
  }

  /** One after the other: the pipe carries the cats' life too. */
  bring(one) {
    one.id = this.uuid();
    one.there = (this.last = (this.last ?? Promise.resolve()).then(async () => {
      const { file, id, name, mediaType } = one, of = Math.ceil(file.size / PIECE);
      for (let at = 0; at < of && this.list.includes(one); at++) {
        const data = await base64(file.slice(at * PIECE, (at + 1) * PIECE));
        const reply = await this.request({ kind: 'gang.file', id, at, of, name, mediaType, data }).catch(() => undefined);
        if (reply?.kind !== 'ok') return false;
      }
      return this.list.includes(one);
    }).catch(() => false));
    one.el.dataset.coming = 'true';
    void one.there.then(ok => { delete one.el.dataset.coming; one.el.dataset.failed = String(!ok); });
  }

  /** What lies on the card now, once the Host has it, without what was taken off meanwhile; null: one did not get there, and is on
   * its way again. */
  async ready() {
    const list = [...this.list], there = await Promise.all(list.map(one => one.there)), still = one => this.list.includes(one);
    const lost = list.filter((one, at) => !there[at] && still(one));
    lost.forEach(one => this.bring(one));
    return lost.length ? null : list.filter(still);
  }

  /** The Host no longer has them. */
  again() { this.list.forEach(one => this.bring(one)); }

  draw(one) {
    const el = this.document.createElement('span'), picture = one.mediaType.startsWith('image/');
    el.className = picture ? 'gang-file picture' : 'gang-file';
    el.title = one.name;
    if (picture) {
      const img = this.document.createElement('img');
      one.url = URL.createObjectURL(one.file);
      img.src = one.url;
      img.alt = one.name;
      el.append(img);
    } else {
      const name = this.document.createElement('span');
      name.textContent = one.name;
      el.append(name);
    }
    const off = this.document.createElement('button');
    off.type = 'button';
    off.textContent = '×';
    off.setAttribute('aria-label', `Remove ${one.name}`);
    off.onclick = () => this.take([one]);
    el.append(off);
    return el;
  }

  take(gone) {
    for (const one of gone) { one.el.remove(); if (one.url) URL.revokeObjectURL(one.url); }
    this.list = this.list.filter(one => !gone.includes(one));
    this.shown();
  }

  shown() { this.row.hidden = !this.list.length; this.changed(); }
}
