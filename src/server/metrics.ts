import type { Event } from '../core/gateway.ts';

/** Counts for Prometheus. Labels only take values of ours, so nobody outside can make them grow without end. */
export class Metrics {
  // These start at zero on purpose: an alert on a counter that didn't exist a moment ago never rings the first time.
  readonly #events = new Map<string, number>([
    ['what="frozen",code="decoy"', 0],
    ['what="frozen",code="guessing"', 0],
  ]);
  readonly #buckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5];
  readonly #counts = this.#buckets.map(() => 0);
  #total = 0;
  #seconds = 0;
  #sealed = Date.now();

  count(event: Pick<Event, 'what' | 'code'>): void {
    const labels = `what="${event.what}",code="${event.code ?? ''}"`;
    this.#events.set(labels, (this.#events.get(labels) ?? 0) + 1);
  }

  sealed(at: number): void {
    this.#sealed = at;
  }

  time(seconds: number): void {
    this.#total += 1;
    this.#seconds += seconds;
    for (const [i, limit] of this.#buckets.entries()) if (seconds <= limit) this.#counts[i] = (this.#counts[i] ?? 0) + 1;
  }

  text(): string {
    const lines = ['# HELP keyhole_events_total What happened to each question.', '# TYPE keyhole_events_total counter'];
    for (const [labels, count] of [...this.#events].sort()) lines.push(`keyhole_events_total{${labels}} ${count}`);
    lines.push('# HELP keyhole_seconds How long each question took.', '# TYPE keyhole_seconds histogram');
    for (const [i, limit] of this.#buckets.entries()) lines.push(`keyhole_seconds_bucket{le="${limit}"} ${this.#counts[i]}`);
    lines.push(`keyhole_seconds_bucket{le="+Inf"} ${this.#total}`, `keyhole_seconds_sum ${this.#seconds}`, `keyhole_seconds_count ${this.#total}`);
    lines.push('# HELP keyhole_last_checkpoint_seconds When this copy last signed the ledger.', '# TYPE keyhole_last_checkpoint_seconds gauge');
    lines.push(`keyhole_last_checkpoint_seconds ${Math.floor(this.#sealed / 1000)}`);
    return `${lines.join('\n')}\n`;
  }
}
