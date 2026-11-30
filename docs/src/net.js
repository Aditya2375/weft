// A small simulated network between replicas. Deterministic: time only moves when tick() is called.
// Each replica can be offline. A message from A to B is delivered once its delay has passed and both are online.
// Messages are not lost, and they may arrive out of order and more than once; the Doc must cope.
export class Net {
  constructor(docs, opts = {}) {
    this.docs = docs;
    this.now = 0;
    this.latency = opts.latency ?? 400;
    this.jitter = opts.jitter ?? 0;
    this.dupRate = opts.dupRate ?? 0;
    this.online = Object.fromEntries(Object.keys(docs).map((k) => [k, true]));
    this.flight = [];
    this.rnd = opts.rnd || Math.random;
    this.onApply = opts.onApply || (() => {});
    this.sent = 0; this.delivered = 0;
  }
  broadcast(from, op) {
    for (const to of Object.keys(this.docs)) {
      if (to === from) continue;
      const copies = this.rnd() < this.dupRate ? 2 : 1;
      for (let i = 0; i < copies; i++) {
        this.flight.push({ from, to, op, at: this.now + this.latency + Math.floor(this.rnd() * (this.jitter + 1)) });
      }
      this.sent++;
    }
  }
  inFlight() { return this.flight.length; }
  tick(ms) {
    this.now += ms;
    this.flight.sort((a, b) => a.at - b.at);
    for (let i = 0; i < this.flight.length;) {
      const m = this.flight[i];
      if (m.at <= this.now && this.online[m.from] !== false && this.online[m.to]) {
        this.flight.splice(i, 1);
        const done = this.docs[m.to].receive(m.op);
        if (done.length) this.onApply(m.to, done);
        this.delivered++;
      } else i++;
    }
  }
  // Messages wait while either end is offline. Messages sent from an offline replica leave when it returns.
  quiet() { return this.flight.length === 0 && Object.values(this.docs).every((d) => d.pending.length === 0); }
}
