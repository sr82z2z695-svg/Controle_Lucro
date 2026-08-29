'use strict';
const EventEmitter = require('events');

class Hub extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
    this.clients = new Map(); // userId -> Set<res>
  }

  subscribe(userId, res) {
    if (!this.clients.has(userId)) this.clients.set(userId, new Set());
    this.clients.get(userId).add(res);
  }

  unsubscribe(userId, res) {
    const set = this.clients.get(userId);
    if (set) set.delete(res);
  }

  publish(userId, event, data) {
    const set = this.clients.get(userId);
    if (!set || set.size === 0) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) {
      try { res.write(payload); } catch { set.delete(res); }
    }
  }

  broadcast(event, data) {
    for (const userId of this.clients.keys()) this.publish(userId, event, data);
  }

  count() {
    let n = 0;
    for (const set of this.clients.values()) n += set.size;
    return n;
  }
}

module.exports = new Hub();
