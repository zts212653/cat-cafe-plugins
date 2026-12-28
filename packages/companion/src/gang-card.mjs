import { GangFiles } from './gang-files.mjs';

/** 猫猫团伙 (F336; the owner 12-27: 「点开 某只咪 打字可能就是给他们发消息」): the card of the cat that was pressed. Who lives in which
 * body is chosen in Café; the Host tells it (`gang.read`, private to a Host that grants it) and sends one of them home or calls him
 * back (`gang.write`). Without that grant the card stays the one name card it was. */
const PLAY_MS = 700; // his clapperboard has clapped, his paper ball has rolled off (frames.css)
const BODIES = Object.freeze({ director: '小导演', xianxian: '宪宪', yanyan: '砚砚', naigai: '奶盖' });

/** What is sent: to him by his own handle, unless you name somebody yourself or leave it open who answers. */
export const addressed = (text, mention) => (mention && !text.startsWith('@') ? `${mention} ${text}`.trim() : text);

/** send(text): true once it is in the conversation (it says itself why not). It is not written through the conversation's composer: what
 * the owner left half written there in Café stays. */
export class GangCard {
  constructor({ document, request, send, sendFiles, openConversation, settings, done, status }) {
    this.$ = id => document.getElementById(id);
    Object.assign(this, { request, send, sendFiles, openConversation, done, status, view: null, who: 'director', anyone: false, sending: false, opened: 0 });
    const trouble = text => { this.failed(true); status(text); };
    this.files = new GangFiles({ document, request, say: trouble, changed: () => this.render() });
    this.$('gang-message').oninput = () => { this.render(); this.typing(); };
    this.$('gang-to').onclick = () => { this.anyone = !this.anyone; this.render(); this.focus(); };
    this.$('gang-compose').onsubmit = event => { event.preventDefault(); void this.submit(); };
    this.$('gang-home').onclick = () => void this.sendHome();
    this.$('gang-more').onclick = settings;
    this.$('gang-choose').onclick = () => void openConversation();
    this.$('settings-gang-open').onclick = () => void openConversation();
  }

  /** The Host has it: each cat has his own card. */
  get active() { return this.view !== null; }

  get body() { return this.view?.bodies.find(body => body.id === this.who); }

  async load() {
    const reply = await this.request({ kind: 'gang.read' }).catch(() => undefined);
    if (reply?.kind !== 'gang') return;
    this.view = reply;
    this.render();
  }

  /** His card. What was being written stays: it is only somebody else it goes to. */
  open(who) {
    if (Object.hasOwn(BODIES, who ?? '')) { this.who = who; this.anyone = false; }
    this.opened++;
    if (this.active) this.$('menu').classList.remove('sent');
    this.render();
  }

  focus() { (this.body?.resident ? this.$('gang-message') : this.$('gang-choose')).focus({ preventScroll: true }); }

  render() {
    if (!this.active) return;
    const resident = this.body?.resident ?? null, name = resident?.name ?? BODIES[this.who];
    this.$('menu').dataset.gang = '';
    this.$('menu').dataset.who = this.who;
    this.$('menu').classList.add('framed');
    this.$('menu').dataset.voice = String(resident?.voice === true);
    this.$('gang-card').hidden = false;
    this.$('settings-gang-open').hidden = false;
    this.$('settings-partner-open').hidden = true;
    const face = this.$('gang-face');
    face.hidden = !resident?.face;
    if (resident?.face) face.src = `data:image/png;base64,${resident.face}`;
    this.$('gang-name').textContent = name;
    this.$('gang-model').textContent = resident ? resident.model : 'Nobody lives in him yet';
    this.$('gang-compose').hidden = !resident;
    this.$('gang-choose').hidden = resident !== null;
    this.$('gang-to').textContent = this.anyone ? 'Anyone' : `@${name}`;
    const placeholder = this.anyone ? 'Ask the group…' : `Message ${name}…`;
    this.$('gang-message').placeholder = placeholder;
    this.$('gang-message').setAttribute('aria-label', placeholder);
    this.$('gang-send').disabled = this.sending || !(this.files.size || this.$('gang-message').value.trim());
  }

  /** What is his on the frame takes part: a little with each letter you type, … */
  typing() {
    const { classList } = this.$('menu');
    classList.add('typing');
    clearTimeout(this.still);
    this.still = setTimeout(() => classList.remove('typing'), 170);
  }

  /** … and in full when it goes: the clapperboard claps, the paper ball rolls off, the tuft springs, the foam wobbles. */
  play() {
    const { classList } = this.$('menu');
    classList.remove('typing');
    classList.add('sent');
    const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    return new Promise(over => setTimeout(over, calm ? 0 : PLAY_MS));
  }

  /** What the line under the card says is a trouble, not a hint. */
  failed(on) { this.$('menu-status').dataset.failed = String(on); }

  async submit() {
    const input = this.$('gang-message'), text = input.value.trim(), resident = this.body?.resident;
    if (!(text || this.files.size) || !resident || this.sending) return;
    this.sending = true;
    this.failed(false);
    this.render();
    const played = this.play(), { opened } = this;
    const words = addressed(text, this.anyone ? null : resident.mention), files = await this.files.ready();
    const sent = files?.length ? await this.sendWith(words, files) : files !== null && text !== '' && await this.send(words);
    this.sending = false;
    // what came on the card meanwhile is for the next one
    if (sent && input.value.trim() === text) input.value = '';
    if (sent) this.files.take(files);
    this.render();
    if (sent) {
      await played;
      // unless he has gone on meanwhile: to the card of another, into the settings, or with a second message
      if (this.opened === opened && !this.sending && !this.$('menu').hidden) this.done();
      return;
    }
    this.$('menu').classList.remove('sent'); // it did not go: the ball is back
    if (files === null) this.status('A file did not get there. Try again.');
    this.failed(files === null || files.length > 0 || text !== '');
  }

  /** His words with what lies on the card. The same id as long as neither has changed: one message, however often it is pressed. */
  async sendWith(text, files) {
    const ids = files.map(one => one.id), same = JSON.stringify([text, ids]);
    if (this.pending?.same !== same) this.pending = { same, id: crypto.randomUUID() };
    const reply = await this.sendFiles({ text, clientMessageId: this.pending.id, files: ids });
    if (reply?.delivery === 'accepted') { this.pending = null; return true; }
    if (reply?.kind === 'error' && reply.code === 'invalid_request') this.files.again();
    return false;
  }

  async sendHome() {
    const reply = await this.request({ kind: 'gang.write', body: { id: this.who, onDesktop: false } }).catch(() => undefined);
    this.failed(reply?.kind !== 'gang');
    if (reply?.kind !== 'gang') return this.status('He did not hear it. Try again.');
    this.view = reply;
    this.done();
  }
}
