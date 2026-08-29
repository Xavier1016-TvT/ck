import { request } from './client';

function withQuery(path, params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    query.set(k, Array.isArray(v) ? v.join(',') : String(v));
  });
  const qs = query.toString();
  return `${path}${qs ? `?${qs}` : ''}`;
}

export function fetchInventory(params) {
  return request(withQuery('/api/inventory', params));
}

export function fetchInventoryFilterOptions() {
  return request('/api/inventory/filter-options');
}

export function fetchLocationUpdateBatches(params) {
  return request(withQuery('/api/inventory/location-update/batches', params));
}

export function updateBatchLocations(payload) {
  return request('/api/inventory/location-update', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchMaterialBatches(materialId, params = {}) {
  return request(withQuery(`/api/inventory/${materialId}/batches`, params));
}

export function fetchMaterialLocks(materialId) {
  return request(`/api/inventory/${materialId}/locks`);
}

export function fetchStockTransactions(params) {
  return request(withQuery('/api/stock-transactions', params));
}

export function fetchInbounds(params) {
  return request(withQuery('/api/inbounds', params));
}
export function fetchInbound(id) {
  return request(`/api/inbounds/${id}`);
}
export function createInbound(payload) {
  return request('/api/inbounds', { method: 'POST', body: JSON.stringify(payload) });
}
export function updateInbound(id, payload) {
  return request(`/api/inbounds/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
}
export function confirmInbound(id) {
  return request(`/api/inbounds/${id}/confirm`, { method: 'POST' });
}
export function deleteInbound(id) {
  return request(`/api/inbounds/${id}`, { method: 'DELETE' });
}
export function importInbound(payload) {
  return request('/api/inbounds/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function previewInboundMatch(payload) {
  return request('/api/inbounds/match-preview', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createInboundFromMatch(payload) {
  return request('/api/inbounds/from-match', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchOutbounds(params) {
  return request(withQuery('/api/outbounds', params));
}
export function fetchOutbound(id) {
  return request(`/api/outbounds/${id}`);
}
export function createOutbound(payload) {
  return request('/api/outbounds', { method: 'POST', body: JSON.stringify(payload) });
}
export function updateOutbound(id, payload) {
  return request(`/api/outbounds/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
}
export function confirmOutbound(id) {
  return request(`/api/outbounds/${id}/confirm`, { method: 'POST' });
}
export function deleteOutbound(id) {
  return request(`/api/outbounds/${id}`, { method: 'DELETE' });
}
export function importOutbound(payload) {
  return request('/api/outbounds/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function previewOutboundMatch(payload) {
  return request('/api/outbounds/match-preview', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createOutboundFromMatch(payload) {
  return request('/api/outbounds/from-match', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchAdjusts(params) {
  return request(withQuery('/api/adjusts', params));
}
export function fetchAdjust(id) {
  return request(`/api/adjusts/${id}`);
}
export function createAdjust(payload) {
  return request('/api/adjusts', { method: 'POST', body: JSON.stringify(payload) });
}
export function updateAdjust(id, payload) {
  return request(`/api/adjusts/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
}
export function confirmAdjust(id) {
  return request(`/api/adjusts/${id}/confirm`, { method: 'POST' });
}
export function deleteAdjust(id) {
  return request(`/api/adjusts/${id}`, { method: 'DELETE' });
}
export function importAdjust(payload) {
  return request('/api/adjusts/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function convertMaterial(payload) {
  return request('/api/inventory/convert', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
