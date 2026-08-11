import { request } from './client';

export function fetchBoms(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/boms?${q}`);
}

export function fetchBom(id) {
  return request(`/api/boms/${id}`);
}

export function createBom(body) {
  return request('/api/boms', { method: 'POST', body: JSON.stringify(body) });
}

export function previewBomMatch(body) {
  return request('/api/boms/match-preview', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function reimportBom(id, body) {
  return request(`/api/boms/${id}/reimport`, { method: 'POST', body: JSON.stringify(body) });
}

export function updateBom(id, body) {
  return request(`/api/boms/${id}`, { method: 'PUT', body: JSON.stringify(body) });
}

export function deleteBom(id) {
  return request(`/api/boms/${id}`, { method: 'DELETE' });
}
