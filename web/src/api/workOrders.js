import { request } from './client';

export function fetchWorkOrders(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/work-orders?${q}`);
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

export function purchaseFromShortage(id, body) {
  return request(`/api/work-orders/${id}/purchase-from-shortage`, {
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

export function deleteWorkOrder(id) {
  return request(`/api/work-orders/${id}`, { method: 'DELETE' });
}
