// Two interchangeable transports with the same small interface:
//  - 'peer': WebRTC via PeerJS. Laptop hosts, phones connect directly.
//  - 'local': BroadcastChannel between tabs of one browser (testing, one-device play).

const PREFIX = 'siegeworks-v1-';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeCode(n = 5) {
  let s = '';
  for (let i = 0; i < n; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

export function normaliseCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function emitter() {
  const map = {};
  return {
    on(ev, fn) {
      (map[ev] ||= []).push(fn);
    },
    emit(ev, ...args) {
      for (const fn of map[ev] || []) {
        try {
          fn(...args);
        } catch (e) {
          console.error(e);
        }
      }
    },
  };
}

// ============================================================ host
export function startHost(code, mode = 'peer') {
  const em = emitter();
  const clients = new Map(); // id -> send fn
  const host = {
    code,
    mode,
    on: em.on,
    send(id, msg) {
      const c = clients.get(id);
      if (c) c.send(msg);
    },
    clients: () => [...clients.keys()],
    close() {},
  };
  if (mode === 'local') {
    const ch = new BroadcastChannel(PREFIX + code);
    ch.onmessage = (e) => {
      const { from, to, msg, kind } = e.data || {};
      if (to !== 'host') return;
      if (kind === 'open') {
        clients.set(from, { send: (m) => ch.postMessage({ from: 'host', to: from, msg: m }) });
        em.emit('join', from);
        return;
      }
      if (kind === 'close') {
        clients.delete(from);
        em.emit('leave', from);
        return;
      }
      if (!clients.has(from)) {
        clients.set(from, { send: (m) => ch.postMessage({ from: 'host', to: from, msg: m }) });
        em.emit('join', from);
      }
      em.emit('message', from, msg);
    };
    host.close = () => ch.close();
    setTimeout(() => em.emit('ready', code), 0);
    return host;
  }
  if (!window.Peer) {
    setTimeout(() => em.emit('error', 'The connection library did not load. Check your internet connection.'), 0);
    return host;
  }
  let peer;
  let stopped = false;
  let tries = 0;
  const open = () => {
    peer = new window.Peer(PREFIX + code, { debug: 1 });
    peer.on('open', () => {
      tries = 0;
      em.emit('ready', code);
    });
    peer.on('connection', (conn) => {
      const id = conn.peer + ':' + conn.connectionId;
      conn.on('open', () => {
        clients.set(id, {
          send: (m) => {
            if (!conn.open) return;
            try {
              conn.send(m);
            } catch (e) {
              console.warn('send failed', e);
            }
          },
          conn,
        });
        em.emit('join', id);
      });
      conn.on('data', (msg) => em.emit('message', id, msg));
      // only a closed link means the phone has gone; errors can be transient
      conn.on('close', () => {
        if (clients.has(id)) {
          clients.delete(id);
          em.emit('leave', id);
        }
      });
      conn.on('error', (e) => console.warn('connection error', e));
    });
    peer.on('disconnected', () => {
      // lost the signalling server; existing phone links keep working
      setTimeout(() => peer && !peer.destroyed && peer.disconnected && peer.reconnect(), 2000);
    });
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id') em.emit('warn', 'Waiting for the previous session with this code to expire\u2026');
      else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) em.emit('warn', 'Connection server unreachable, retrying\u2026');
      else console.warn('peer error', err.type, err);
      if (peer.destroyed && !stopped && tries++ < 40) setTimeout(open, 3000);
    });
  };
  open();
  host.close = () => {
    stopped = true;
    if (peer) peer.destroy();
  };
  return host;
}

// ============================================================ client
export function connectClient(code, mode = 'peer') {
  const em = emitter();
  const me = 'c' + Math.random().toString(36).slice(2, 10);
  let status = 'connecting';
  const setStatus = (s) => {
    if (s === status) return;
    status = s;
    em.emit('status', s);
  };
  const client = { on: em.on, send() {}, status: () => status, close() {} };

  if (mode === 'local') {
    const ch = new BroadcastChannel(PREFIX + code);
    ch.onmessage = (e) => {
      const { to, msg } = e.data || {};
      if (to !== me) return;
      setStatus('open');
      em.emit('message', msg);
    };
    client.send = (msg) => ch.postMessage({ from: me, to: 'host', msg });
    ch.postMessage({ from: me, to: 'host', kind: 'open' });
    setTimeout(() => {
      setStatus('open');
      em.emit('open');
    }, 50);
    window.addEventListener('beforeunload', () => ch.postMessage({ from: me, to: 'host', kind: 'close' }));
    client.close = () => ch.close();
    return client;
  }

  if (!window.Peer) {
    setTimeout(() => {
      setStatus('error');
      em.emit('error', 'The connection library did not load. Check your internet connection.');
    }, 0);
    return client;
  }
  let peer = null;
  let conn = null;
  let retry = 0;
  let closed = false;
  let timer = null;
  let dialAt = 0;
  let lastRx = Date.now();
  const queue = [];
  client.send = (msg) => {
    if (conn && conn.open) {
      try {
        conn.send(msg);
        return;
      } catch (e) {}
    }
    queue.push(msg);
    if (queue.length > 20) queue.shift();
  };
  const newPeer = () => {
    const p = (peer = new window.Peer({ debug: 1 }));
    p.on('open', () => p === peer && linkUp());
    p.on('error', (err) => {
      if (p !== peer) return;
      if (err.type === 'peer-unavailable' && !client.warned) {
        client.warned = true;
        em.emit('error', 'No game found with that code yet. Check the code on the laptop; still trying.');
      }
      if (!(conn && conn.open)) schedule();
    });
    p.on('disconnected', () => {
      if (closed || p !== peer) return;
      if (conn && conn.open) setTimeout(() => p === peer && !p.destroyed && p.disconnected && p.reconnect(), 1500);
      else {
        // the server may still hold our old id: start afresh
        peer = null;
        try {
          p.destroy();
        } catch (e) {}
        schedule();
      }
    });
  };
  const dial = () => {
    if (closed) return;
    if (conn && conn.open) return setStatus('open');
    setStatus('connecting');
    if (!peer || peer.destroyed) return newPeer();
    if (peer.open) return linkUp();
    if (peer.disconnected) {
      try {
        peer.reconnect();
      } catch (e) {
        try {
          peer.destroy();
        } catch (e2) {}
        peer = null;
        newPeer();
      }
    }
  };
  const linkUp = () => {
    if (conn && conn.open) return setStatus('open');
    if (conn && !conn.open && Date.now() - dialAt < 8000) return; // an attempt is already under way
    if (conn) {
      try {
        conn.close();
      } catch (e) {}
    }
    const c = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
    conn = c;
    dialAt = Date.now();
    if (!c) return schedule();
    const live = () => c === conn;
    c.on('open', () => {
      if (!live()) return c.close();
      retry = 0;
      client.warned = false;
      lastRx = Date.now();
      setStatus('open');
      em.emit('open');
      while (queue.length && c.open) c.send(queue.shift());
    });
    c.on('data', (msg) => {
      if (!live()) return;
      lastRx = Date.now();
      if (msg && msg.t === 'pong') return;
      em.emit('message', msg);
    });
    c.on('close', () => {
      if (!live()) return;
      conn = null;
      setStatus('connecting');
      schedule();
    });
    c.on('error', () => {
      if (!live()) return;
      if (!c.open) conn = null;
      schedule();
    });
  };
  const schedule = () => {
    if (closed || timer) return;
    retry = Math.min(retry + 1, 6);
    timer = setTimeout(() => {
      timer = null;
      dial();
    }, 600 * retry);
  };
  const drop = () => {
    const c = conn;
    conn = null;
    if (c) {
      try {
        c.close();
      } catch (e) {}
    }
  };
  // a link can look open for a while after the phone wakes: watch for silence
  setInterval(() => {
    if (closed) return;
    if (conn && conn.open) {
      try {
        conn.send({ t: 'ping' });
      } catch (e) {}
      if (Date.now() - lastRx > 35000) {
        drop();
        dial();
      }
    } else if (!timer) dial();
  }, 10000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || closed) return;
    if (conn && conn.open && Date.now() - lastRx > 20000) drop();
    dial();
  });
  dial();
  client.close = () => {
    closed = true;
    if (peer) peer.destroy();
  };
  return client;
}
