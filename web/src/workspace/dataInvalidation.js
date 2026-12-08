// Session-local versions: notifications carry no business data and never write storage.
const versions = new Map();
const listeners = new Set();
let revision = 0;
export const subscribeInvalidation = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const dataVersion = (topics) => Math.max(0, ...topics.map((key) => versions.get(key) || 0));
export function invalidateData(topics) {
  if (!topics.length) return;
  revision += 1;
  topics.forEach((key) => versions.set(key, revision));
  listeners.forEach((listener) => listener());
}

// Keep this mapping next to the notification mechanism, not in business services.
export function mutationTopics(path, method = 'GET', result = {}, body = {}) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) return [];
  const parts = path.split('?')[0].split('/').filter(Boolean);
  const [, resource, rawId, ...rest] = parts;
  if (resource === 'subcontract') return rest.includes('preview') ? [] : ['subcontract'];
  if (parts[0] !== 'api') return [];
  if (resource === 'adjusts' && rawId === 'material-snapshot') return [];
  if (rest.includes('correction-preview')) return [];
  if (['match-preview', 'suggest-code', 'check-code', 'check-similar'].includes(rawId)
      || (resource === 'materials' && rawId === 'confusion' && rest[0] === 'lookup')) return [];
  const topics = new Set();
  const add = (...keys) => keys.forEach((key) => topics.add(key));
  const entity = result?.order || result;
  const id = /^\d+$/.test(rawId || '') ? rawId : entity?.id;
  const detail = (key) => { add(key); if (id) add(`${key}:${id}`); };
  const stock = () => add('inventory', 'materials', 'stock-transactions', 'production', 'kits', 'dashboard', 'home', 'search');
  if (['inbounds', 'outbounds', 'adjusts'].includes(resource)) {
    detail(resource);
    add('home', 'dashboard');
    // Corrections can change the trace shown on either original document.
    for (const [field, topic] of [['refInboundOrderId', 'inbounds'], ['refOutboundOrderId', 'outbounds']]) {
      const reference = body?.[field] || entity?.[field];
      if (reference) add(topic, `${topic}:${reference}`);
    }
    if (rest.includes('confirm') || ['import', 'from-match'].includes(rawId)) {
      stock();
      add('inbounds', 'outbounds', 'pending-stock');
    }
  } else if (resource === 'inventory') {
    stock();
  } else if (resource === 'materials') {
    detail('materials');
    add('inventory', 'search');
    if (rest.includes('correction')) add('inbounds', 'outbounds', 'adjusts', 'stock-transactions', 'purchases', 'production', 'boms', 'kits');
  } else if (resource === 'purchases') {
    detail('purchases');
    add('production', 'pending-stock', 'home', 'dashboard');
    if (rest.includes('receive') || rest.includes('confirm') || rest.includes('receipts')) {
      stock();
      add('inbounds');
    }
  } else if (resource === 'work-orders' || resource === 'kits') {
    detail('production');
    add('kits', 'purchases', 'pending-stock', 'home', 'dashboard');
    if (resource === 'kits' || rest.some((part) => ['locks', 'stock', 'confirm-send', 'send-factory', 'close', 'abort'].includes(part))) {
      stock();
      add('inbounds', 'outbounds');
    }
  }
  return [...topics];
}
