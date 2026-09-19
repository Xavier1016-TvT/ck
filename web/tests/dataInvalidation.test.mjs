import test from 'node:test';
import assert from 'node:assert/strict';
import { mutationTopics, invalidateData, dataVersion, subscribeInvalidation } from '../src/workspace/dataInvalidation.js';

test('reads, previews and login never invalidate business data', () => {
  for (const path of ['/api/inbounds', '/api/inventory', '/api/materials']) assert.deepEqual(mutationTopics(path), []);
  for (const path of ['/api/inbounds/match-preview', '/api/outbounds/match-preview', '/api/materials/check-similar', '/api/materials/confusion/lookup', '/api/auth/login']) {
    assert.deepEqual(mutationTopics(path, 'POST'), []);
  }
});
test('draft writes affect documents, confirmations also affect stock consumers', () => {
  for (const resource of ['inbounds', 'outbounds', 'adjusts']) {
    const draft = mutationTopics(`/api/${resource}`, 'POST', { id: 42 });
    assert(draft.includes(`${resource}:42`));
    assert(!draft.includes('inventory'));
    const confirmed = mutationTopics(`/api/${resource}/42/confirm`, 'POST');
    for (const topic of [resource, `${resource}:42`, 'inventory', 'materials', 'production', 'stock-transactions']) assert(confirmed.includes(topic), topic);
  }
});
test('corrections invalidate the original document from payload or response', () => {
  for (const [result, payload] of [[{}, { refInboundOrderId: 99 }], [{ refInboundOrderId: 99 }, {}]]) {
    assert(mutationTopics('/api/outbounds/42/confirm', 'POST', result, payload).includes('inbounds:99'));
  }
});
test('receipts, production stock, locks, location changes and conversions notify stock consumers', () => {
  for (const path of ['/api/purchases/1/receipts/2/confirm', '/api/work-orders/1/shipments/2/stock', '/api/work-orders/1/prep-list/confirm-send', '/api/work-orders/1/locks/adjust', '/api/inventory/location-update', '/api/inventory/convert']) {
    assert(mutationTopics(path, 'POST').includes('inventory'), path);
  }
});
test('versions retain pending invalidation for hidden consumers, isolate unrelated topics and unsubscribe', () => {
  let calls = 0;
  const off = subscribeInvalidation(() => calls++);
  const before = dataVersion(['inventory']);
  invalidateData(['inbounds']);
  assert.equal(dataVersion(['inventory']), before);
  invalidateData(['inventory', 'materials']);
  assert(dataVersion(['inventory']) > before);
  const latest = dataVersion(['inventory']);
  assert.equal(dataVersion(['materials']), latest);
  assert.equal(calls, 2);
  off();
  invalidateData(['inventory']);
  assert.equal(calls, 2);
});
