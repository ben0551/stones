/* Stones — online multiplayer.
 *
 * The host's browser is the authority: it owns the engine and broadcasts the
 * serialised state after every action. The guest sends move intents only.
 *
 * Transport is a PeerJS WebRTC data channel, so a static GitHub Pages site can
 * host real online games with no server of its own. Adapted from the Boxes
 * online implementation.
 */
(function (root) {
  'use strict';

  const Engine = root.StonesEngine;

  const PREFIX = 'stones-v1-';
  const BROKER = { host: '0.peerjs.com', port: 443, secure: true, path: '/' };
  const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

  function makeCode(length) {
    let out = '';
    const n = length || 4;
    for (let i = 0; i < n; i++) out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    return out;
  }

  function normalizeCode(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  }

  function peerIdForCode(code) {
    return PREFIX + normalizeCode(code);
  }

  function inviteLink(code) {
    return root.location.origin + root.location.pathname + '?join=' + normalizeCode(code);
  }

  class StonesOnline {
    constructor(opts) {
      this.role = opts.role; // 'host' | 'guest'
      this.name = opts.name || (opts.role === 'host' ? 'Host' : 'Guest');
      this.onState = opts.onState || function () {};
      this.onEvent = opts.onEvent || function () {};
      this.state = null;
      this.seat = opts.role === 'host' ? 0 : 1;
      this.peer = null;
      this.conn = null;
      this.code = opts.code || null;
      this.partnerName = null;
      this.closed = false;
      this._timers = [];
    }

    later(fn, ms) {
      const id = root.setTimeout(fn, ms);
      this._timers.push(id);
      return id;
    }

    create(code) {
      const self = this;
      this.code = code || makeCode(4);
      this.peer = new root.Peer(peerIdForCode(this.code), BROKER);
      this.peer.on('open', function () {
        self.onEvent({ type: 'created', code: self.code, link: inviteLink(self.code) });
      });
      this.peer.on('connection', function (conn) {
        if (self.conn) {
          conn.on('open', function () { conn.send({ t: 'full' }); conn.close(); });
          return;
        }
        self.conn = conn;
        conn.on('data', function (d) { self.onGuestData(d); });
        conn.on('close', function () {
          self.conn = null;
          self.partnerName = null;
          self.onEvent({ type: 'peer-left' });
        });
        conn.on('error', function (err) {
          self.onEvent({ type: 'error', message: 'Connection error: ' + String(err) });
        });
      });
      this.peer.on('error', function (err) {
        const type = err && err.type ? err.type : String(err);
        if (type === 'unavailable-id') {
          self.onEvent({ type: 'error', message: 'That room code is already in use.' });
        } else if (type === 'network') {
          self.onEvent({ type: 'error', message: 'Network error' });
        } else {
          self.onEvent({ type: 'error', message: type });
        }
      });
    }

    onGuestData(d) {
      if (!d || !d.t) return;
      if (d.t === 'join') {
        this.partnerName = String(d.name || 'Player 2').slice(0, 24);
        this.state = Engine.createGame({
          mode: 'online',
          difficulty: 'online',
          startedAt: Date.now()
        });
        this.broadcast();
        this.onEvent({ type: 'start', code: this.code, link: inviteLink(this.code), partner: this.partnerName });
        return;
      }
      if (d.t === 'move') {
        if (!this.state || this.state.current !== 1 || this.state.phase !== 'play') return;
        const row = Number(d.row);
        const index = Number(d.index);
        if (!Number.isInteger(row) || !Number.isInteger(index)) return;
        if (!Engine.isLegalMove(this.state, row, index)) {
          this.broadcast(); // resync a desynced guest
          return;
        }
        this.state = Engine.applyMove(this.state, row, index);
        this.broadcast();
        return;
      }
      if (d.t === 'rematch') {
        this.newGame();
        return;
      }
      if (d.t === 'leave') {
        if (this.conn) this.conn.close();
      }
    }

    join(code) {
      const self = this;
      this.code = normalizeCode(code);
      if (!this.code) {
        this.onEvent({ type: 'error', message: 'Enter a room code.' });
        return;
      }
      this.peer = new root.Peer(undefined, BROKER);
      this.peer.on('open', function () {
        const conn = self.peer.connect(peerIdForCode(self.code), { reliable: true });
        self.conn = conn;
        conn.on('open', function () {
          conn.send({ t: 'join', name: self.name });
          self.onEvent({ type: 'joined' });
        });
        conn.on('data', function (d) { self.onHostData(d); });
        conn.on('close', function () { self.onEvent({ type: 'peer-left' }); });
        conn.on('error', function () { self.onEvent({ type: 'error', message: 'Connection error' }); });
      });
      this.peer.on('error', function (err) {
        const type = err && err.type ? err.type : String(err);
        if (type === 'peer-unavailable') {
          self.onEvent({ type: 'error', message: 'Room not found — check the code with your host.' });
        } else if (type === 'network') {
          self.onEvent({ type: 'error', message: 'Network error — could not reach the matchmaker.' });
        } else {
          self.onEvent({ type: 'error', message: type });
        }
      });
    }

    onHostData(d) {
      if (!d || !d.t) return;
      if (d.t === 'state') {
        try {
          this.state = Engine.deserialize(d.state);
        } catch (e) {
          this.onEvent({ type: 'error', message: 'The match data was invalid.' });
          return;
        }
        this.partnerName = this.partnerName || 'Opponent';
        this.onState(this.state);
        return;
      }
      if (d.t === 'full') {
        this.onEvent({ type: 'error', message: 'That game already has two players.' });
        this.close();
      }
    }

    hostMove(row, index) {
      if (this.role !== 'host' || !this.state) return null;
      if (this.state.current !== 0 || this.state.phase !== 'play') return null;
      if (!Engine.isLegalMove(this.state, row, index)) return null;
      this.state = Engine.applyMove(this.state, row, index);
      return this.state;
    }

    hostApply(row, index) {
      return this.hostMove(row, index);
    }

    guestMove(row, index) {
      if (this.role !== 'guest' || !this.conn) return;
      if (!this.state || this.state.current !== 1 || this.state.phase !== 'play') return;
      if (!Engine.isLegalMove(this.state, row, index)) return;
      this.conn.send({ t: 'move', row: row, index: index });
    }

    rematch() {
      if (this.role === 'host') this.newGame();
      else if (this.conn) this.conn.send({ t: 'rematch' });
    }

    newGame() {
      this.state = Engine.createGame({
        mode: 'online',
        difficulty: 'online',
        startedAt: Date.now()
      });
      this.broadcast();
    }

    broadcast() {
      if (!this.conn || !this.state) return;
      this.conn.send({ t: 'state', state: Engine.serialize(this.state) });
      this.onState(this.state);
    }

    leave() {
      if (this.conn && this.role === 'guest') {
        try { this.conn.send({ t: 'leave' }); } catch (e) { /* ignore */ }
      }
      this.close();
    }

    close() {
      this.closed = true;
      this._timers.forEach(clearTimeout);
      this._timers = [];
      if (this.conn) {
        try { this.conn.close(); } catch (e) { /* ignore */ }
        this.conn = null;
      }
      if (this.peer) {
        try { this.peer.destroy(); } catch (e) { /* ignore */ }
        this.peer = null;
      }
    }
  }

  root.StonesOnline = {
    OnlineGame: StonesOnline,
    makeCode: makeCode,
    normalizeCode: normalizeCode,
    inviteLink: inviteLink,
    BROKER: BROKER
  };
}(typeof self !== 'undefined' ? self : globalThis));