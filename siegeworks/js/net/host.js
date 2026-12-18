// The laptop is the referee: it owns the game state, talks to both phones,
// runs computer players for empty seats, and paces the reveal so the board
// can animate each phase before the next round of orders.
import { startHost } from './transport.js';
import {
  createGame, applySetup, validateSetup, viewFor, submitOrders, unlockOrders, bothLocked, resolvePhase,
  botSetup, botOrders, MAPS,
} from '../engine/index.js';

const SAVE_KEY = 'siegeworks-save';
const tok = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

export function eventsFor(events, role) {
  const out = [];
  for (const e of events) {
    const vis = e.vis || 'all';
    let ok = vis === 'all' || vis === role || (vis === 'both' && role !== 'public');
    if (!ok) continue;
    const text = role === 'att' ? e.textAtt || e.text : role === 'def' ? e.textDef || e.text : e.text;
    if (!text && role === 'public') continue;
    out.push({ ...e, text, textAtt: undefined, textDef: undefined });
  }
  return out;
}

export class GameHost {
  constructor({ code, mode = 'peer', restore = null }) {
    this.code = code;
    this.mode = mode;
    this.listeners = {};
    this.lobby = {
      map: 'greenmoor',
      timer: 0,
      seats: {
        att: { client: null, token: null, name: '', bot: false, connected: false },
        def: { client: null, token: null, name: '', bot: false, connected: false },
      },
    };
    this.state = null;
    this.revealing = false;
    this.reveal = [];
    this.deadline = 0;
    this.drafts = { att: null, def: null };
    this.setupSent = { att: false, def: false };
    this.netStatus = 'starting';
    if (restore) this.restore(restore);
    this.net = startHost(code, mode);
    this.net.on('ready', () => {
      this.netStatus = 'ready';
      this.emit('update');
    });
    this.net.on('error', (msg) => {
      this.netStatus = 'error';
      this.netError = msg;
      this.emit('update');
    });
    this.net.on('warn', (msg) => {
      this.netWarn = msg;
      this.emit('update');
    });
    this.net.on('join', () => {});
    this.net.on('leave', (id) => {
      for (const r of ['att', 'def']) {
        const s = this.lobby.seats[r];
        if (s.client === id) {
          s.connected = false;
          s.client = null;
        }
      }
      this.emit('update');
    });
    this.net.on('message', (id, msg) => this.handle(id, msg));
    if (this._resume) {
      if (this.state.status === 'planning') this.beginPlanning();
      else if (this.state.status === 'setup') this.runBots();
    }
    this.tick = setInterval(() => this.onTick(), 500);
  }

  on(ev, fn) {
    (this.listeners[ev] ||= []).push(fn);
  }
  emit(ev, ...a) {
    for (const fn of this.listeners[ev] || []) fn(...a);
  }

  get stage() {
    if (!this.state) return 'lobby';
    if (this.revealing) return 'reveal';
    if (this.state.status === 'setup') return 'setup';
    if (this.state.status === 'over') return 'over';
    return 'planning';
  }

  // ------------------------------------------------------------ lobby controls (laptop)
  setMap(map) {
    if (this.state || !MAPS[map]) return;
    this.lobby.map = map;
    this.broadcast();
  }
  setTimer(sec) {
    this.lobby.timer = sec;
    this.broadcast();
  }
  setBot(role, on) {
    const s = this.lobby.seats[role];
    s.bot = on;
    if (on) s.name = 'Computer';
    else if (s.name === 'Computer') s.name = '';
    this.broadcast();
    if (this.state) this.runBots();
  }
  canStart() {
    const s = this.lobby.seats;
    return !this.state && (s.att.connected || s.att.bot) && (s.def.connected || s.def.bot);
  }
  start(seed) {
    if (this.state) return;
    this.state = createGame({ map: this.lobby.map, timer: this.lobby.timer }, seed);
    this.setupSent = { att: false, def: false };
    this.broadcast();
    this.runBots();
  }
  newGame() {
    this.state = null;
    this.revealing = false;
    this.reveal = [];
    this.deadline = 0;
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch (e) {}
    this.broadcast();
  }

  // ------------------------------------------------------------ messages from phones
  handle(id, msg) {
    if (!msg || typeof msg !== 'object') return;
    const role = this.roleOf(id);
    if (role) this.lobby.seats[role].lastSeen = Date.now();
    // a phone we no longer recognise (for example after a dropped link): ask it to introduce itself again
    if (!role && msg.t !== 'hello' && msg.t !== 'ping') return this.net.send(id, { t: 'rehello' });
    // orders written for a phase that has already passed are ignored
    const turn = this.state ? `${this.state.day}-${this.state.phase}` : null;
    if (['orders', 'draft', 'unlock'].includes(msg.t) && msg.turn && msg.turn !== turn) {
      if (msg.t === 'orders') this.net.send(id, { t: 'ack', ok: false, errors: ['That phase is already over, so those orders were not used.'] });
      return;
    }
    switch (msg.t) {
      case 'hello':
        return this.hello(id, msg);
      case 'ping':
        return this.net.send(id, { t: 'pong' });
      case 'setup':
        if (!role || !this.state || this.state.status !== 'setup' || this.state.setupDone[role]) return;
        {
          const err = validateSetup(this.state, role, msg.choices);
          if (err) return this.net.send(id, { t: 'ack', ok: false, errors: [err] });
          applySetup(this.state, role, msg.choices);
          this.setupSent[role] = true;
          this.net.send(id, { t: 'ack', ok: true });
          this.afterSetup();
        }
        return;
      case 'orders':
        if (!role || this.stage !== 'planning') return;
        {
          const r = submitOrders(this.state, role, msg.payload);
          this.net.send(id, { t: 'ack', ok: r.ok, errors: r.errors, accepted: r.accepted });
          this.drafts[role] = null;
          this.afterOrders();
        }
        return;
      case 'draft':
        if (role) this.drafts[role] = msg.payload;
        return;
      case 'unlock':
        if (!role || this.stage !== 'planning') return;
        unlockOrders(this.state, role);
        this.broadcast();
        return;
    }
  }

  roleOf(id) {
    for (const r of ['att', 'def']) if (this.lobby.seats[r].client === id) return r;
    return null;
  }

  hello(id, msg) {
    const role = msg.role === 'att' || msg.role === 'def' ? msg.role : null;
    if (!role) return this.net.send(id, { t: 'reject', reason: 'Choose a side.' });
    const seat = this.lobby.seats[role];
    const other = this.lobby.seats[role === 'att' ? 'def' : 'att'];
    if (other.client === id) {
      other.client = null;
      other.connected = false;
    }
    const sameToken = seat.token && msg.token && seat.token === msg.token;
    const stale = !seat.lastSeen || Date.now() - seat.lastSeen > 40000;
    if (seat.connected && seat.client !== id && !sameToken && !stale) {
      return this.net.send(id, { t: 'reject', reason: `Someone is already playing the ${role === 'att' ? 'attacker' : 'defender'}.` });
    }
    if (seat.bot && this.state && !sameToken) {
      return this.net.send(id, { t: 'reject', reason: 'The computer is playing that side. Turn it off on the laptop first.' });
    }
    if (!sameToken) seat.token = tok();
    seat.client = id;
    seat.connected = true;
    seat.lastSeen = Date.now();
    seat.bot = false;
    seat.name = String(msg.name || '').slice(0, 24) || (role === 'att' ? 'Attacker' : 'Defender');
    this.net.send(id, { t: 'welcome', role, token: seat.token, code: this.code });
    this.broadcast();
  }

  // ------------------------------------------------------------ flow
  afterSetup() {
    if (this.state.status !== 'setup') this.beginPlanning();
    this.broadcast();
  }

  afterOrders() {
    if (bothLocked(this.state)) this.resolveNow();
    else this.broadcast();
  }

  beginPlanning() {
    this.drafts = { att: null, def: null };
    this.deadline = this.lobby.timer ? Date.now() + this.lobby.timer * 1000 : 0;
    this.runBots();
  }

  resolveNow() {
    const events = resolvePhase(this.state);
    this.reveal = events;
    this.revealing = true;
    this.revealStart = Date.now();
    this.deadline = 0;
    this.save();
    this.broadcast(events);
    this.emit('reveal', eventsFor(events, 'public'), viewFor(this.state, 'public'));
  }

  // the board calls this every frame while it plays the reveal
  revealPing() {
    if (this.revealing) this.revealStart = Date.now();
  }

  // called by the board when it has finished animating (or the player skips)
  finishReveal() {
    if (!this.revealing) return;
    this.revealing = false;
    if (this.state.status === 'planning') this.beginPlanning();
    this.save();
    this.broadcast();
  }

  runBots() {
    if (!this.state) return;
    const before = this.state.status;
    for (const r of ['att', 'def']) {
      if (!this.lobby.seats[r].bot) continue;
      if (this.state.status === 'setup' && !this.state.setupDone[r]) {
        const c = botSetup(this.state, r, (Math.random() * 1e9) | 0);
        applySetup(this.state, r, c);
        this.setupSent[r] = true;
      }
    }
    if (before === 'setup' && this.state.status === 'planning') {
      this.beginPlanning();
      return;
    }
    if (this.state.status === 'planning' && !this.revealing) {
      for (const r of ['att', 'def']) {
        if (!this.lobby.seats[r].bot || this.state.orders[r]) continue;
        const v = viewFor(this.state, r);
        submitOrders(this.state, r, botOrders(v, r, (Math.random() * 1e9) | 0));
      }
      if (bothLocked(this.state)) {
        setTimeout(() => this.state && this.stage === 'planning' && bothLocked(this.state) && this.resolveNow(), 400);
        return;
      }
    }
    this.broadcast();
  }

  onTick() {
    // never strand the phones if the board stops telling the story (tab closed, frozen)
    if (this.revealing && Date.now() - this.revealStart > 30000) this.finishReveal();
    if (this.stage === 'planning' && this.deadline && Date.now() > this.deadline) {
      this.deadline = 0;
      for (const r of ['att', 'def']) {
        if (this.state.orders[r]) continue;
        submitOrders(this.state, r, this.drafts[r] || { orders: [] });
      }
      this.afterOrders();
    }
    this.emit('tick');
  }

  // ------------------------------------------------------------ outbound
  lobbyInfo() {
    const s = this.lobby.seats;
    return {
      code: this.code,
      map: this.lobby.map,
      timer: this.lobby.timer,
      seats: {
        att: { name: s.att.name, connected: s.att.connected, bot: s.att.bot },
        def: { name: s.def.name, connected: s.def.connected, bot: s.def.bot },
      },
    };
  }

  payloadFor(role, fresh) {
    const p = { t: 'view', stage: this.stage, lobby: this.lobbyInfo(), deadline: this.deadline, now: Date.now() };
    if (this.state) {
      p.view = viewFor(this.state, role);
      p.setupDone = this.state.setupDone[role];
      // always include the latest report, so a phone that slept through the reveal still gets it
      if (this.reveal.length) p.events = eventsFor(this.reveal, role);
      p.fresh = !!fresh;
    }
    return p;
  }

  broadcast(fresh) {
    for (const r of ['att', 'def']) {
      const s = this.lobby.seats[r];
      if (s.client && s.connected) this.net.send(s.client, this.payloadFor(r, fresh));
    }
    this.save();
    this.emit('update');
  }

  publicView() {
    return this.state ? viewFor(this.state, 'public') : null;
  }

  // ------------------------------------------------------------ persistence
  save() {
    if (!this.state) return;
    try {
      const seats = {};
      for (const r of ['att', 'def']) seats[r] = { token: this.lobby.seats[r].token, name: this.lobby.seats[r].name, bot: this.lobby.seats[r].bot };
      localStorage.setItem(SAVE_KEY, JSON.stringify({ code: this.code, mode: this.mode, lobby: { map: this.lobby.map, timer: this.lobby.timer, seats }, state: this.state, at: Date.now() }));
    } catch (e) {}
  }

  restore(saved) {
    this.state = saved.state;
    this.lobby.map = saved.lobby.map;
    this.lobby.timer = saved.lobby.timer;
    for (const r of ['att', 'def']) Object.assign(this.lobby.seats[r], saved.lobby.seats[r], { client: null, connected: false });
    this.revealing = false;
    this._resume = true;
  }

  static loadSave() {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (s && s.state && s.state.status !== 'over' && Date.now() - s.at < 1000 * 60 * 60 * 24 * 3) return s;
    } catch (e) {}
    return null;
  }
}
