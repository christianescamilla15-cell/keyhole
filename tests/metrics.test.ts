import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Metrics } from '../src/server/metrics.ts';

test('what the alerts look at is there from the first moment, and nobody outside chooses a label', () => {
  const metrics = new Metrics();
  assert.match(metrics.text(), /^keyhole_events_total\{what="frozen",code="decoy"\} 0$/m);
  assert.match(metrics.text(), /^keyhole_events_total\{what="frozen",code="guessing"\} 0$/m);
  assert.match(metrics.text(), /^keyhole_last_checkpoint_seconds \d{10}$/m);
  metrics.count({ what: 'frozen', code: 'decoy' });
  metrics.count({ what: 'answered', code: null });
  metrics.time(0.02);
  metrics.time(9);
  metrics.sealed(1_800_000_000_000);
  const text = metrics.text();
  assert.match(text, /what="frozen",code="decoy"\} 1$/m);
  assert.match(text, /what="answered",code=""\} 1$/m);
  assert.match(text, /le="0.01"\} 0\n.*le="0.025"\} 1\n/);
  assert.match(text, /le="2.5"\} 1\n.*le="\+Inf"\} 2\n/);
  assert.match(text, /^keyhole_last_checkpoint_seconds 1800000000$/m);
});
