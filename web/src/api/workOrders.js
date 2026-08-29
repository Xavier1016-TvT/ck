import { request } from './client';

export function fetchWorkOrders(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/work-orders?${q}`);
}

export function fetchWorkOrderStats() {
  return request('/api/work-orders/stats');
}

export function fetchPrepLists(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/work-orders/prep-lists?${q}`);
}

export function fetchWorkOrder(id) {
  return request(`/api/work-orders/${id}`);
}

export function createWorkOrder(body) {
  return request('/api/work-orders', { method: 'POST', body: JSON.stringify(body) });
}

export function updateWorkOrder(id, body) {
  return request(`/api/work-orders/${id}`, { method: 'PUT', body: JSON.stringify(body) });
}

export function updateMilestones(id, body) {
  return request(`/api/work-orders/${id}/milestones`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export function startProduction(id) {
  return request(`/api/work-orders/${id}/start-production`, { method: 'POST', body: '{}' });
}

export function confirmPrep(id) {
  return request(`/api/work-orders/${id}/confirm-prep`, { method: 'POST', body: '{}' });
}

export function sendToFactory(id, body) {
  return request(`/api/work-orders/${id}/send-factory`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function addWorkOrderItem(id, body) {
  return request(`/api/work-orders/${id}/items`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function addProduceQty(id, body) {
  return request(`/api/work-orders/${id}/produce`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function completeProduction(id) {
  return request(`/api/work-orders/${id}/complete-production`, { method: 'POST', body: '{}' });
}

export function addDelivery(id, body) {
  return request(`/api/work-orders/${id}/deliveries`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function addShipment(id, body) {
  return request(`/api/work-orders/${id}/shipments`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function stockShipment(id, shipmentId) {
  return request(`/api/work-orders/${id}/shipments/${shipmentId}/stock`, {
    method: 'POST',
    body: '{}',
  });
}

export function closeWorkOrder(id, body) {
  return request(`/api/work-orders/${id}/close`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function abortWorkOrder(id) {
  return request(`/api/work-orders/${id}/abort`, { method: 'POST', body: '{}' });
}

export function batchAddShipments(body) {
  return request('/api/work-orders/batch-return', {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function purchaseFromShortage() {
  throw new Error('请在备料页提交采购需求');
}

export function saveWorkOrderLocks(id, body) {
  return request(`/api/work-orders/${id}/locks`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function fetchPurchaseRequestPreview(id) {
  return request(`/api/work-orders/${id}/purchase-request-preview`);
}

export function submitPurchaseRequest(id, body) {
  return request(`/api/work-orders/${id}/purchase-requests`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function fetchWorkOrderPurchaseRequests(id) {
  return request(`/api/work-orders/${id}/purchase-requests`);
}

export function adjustWorkOrderLock(id, body) {
  return request(`/api/work-orders/${id}/locks/adjust`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function transferWorkOrderLock(id, body) {
  return request(`/api/work-orders/${id}/locks/transfer`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function fetchLockLogs(id, params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/work-orders/${id}/lock-logs?${q}`);
}

export function fetchPurchaseProgress(id) {
  return request(`/api/work-orders/${id}/purchase-progress`);
}

export function setPurchaseArrived(id, body) {
  return request(`/api/work-orders/${id}/purchase-arrived`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function createKit(id, body) {
  return request(`/api/work-orders/${id}/kit`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function generatePrepList(id) {
  return request(`/api/work-orders/${id}/prep-list`, { method: 'POST', body: '{}' });
}

export function fetchPrepList(id) {
  return request(`/api/work-orders/${id}/prep-list`);
}

export function updatePrepList(id, body) {
  return request(`/api/work-orders/${id}/prep-list`, {
    method: 'PUT',
    body: JSON.stringify(body || {}),
  });
}

export function recalcPrepList(id) {
  return request(`/api/work-orders/${id}/prep-list/recalc`, { method: 'POST', body: '{}' });
}

export function resyncBomFromLatest(id) {
  return request(`/api/work-orders/${id}/resync-bom`, { method: 'POST', body: '{}' });
}

export function markPrepListPrinted(id) {
  return request(`/api/work-orders/${id}/prep-list/print`, { method: 'POST', body: '{}' });
}

export function confirmPrepSend(id, body) {
  return request(`/api/work-orders/${id}/prep-list/confirm-send`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function deleteWorkOrder(id) {
  return request(`/api/work-orders/${id}`, { method: 'DELETE' });
}
