import { request } from './client';

export function fetchKits(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/kits?${q}`);
}

export function fetchKit(id) {
  return request(`/api/kits/${id}`);
}

export function issueKit(id) {
  return request(`/api/kits/${id}/issue`, { method: 'POST', body: '{}' });
}

export function cancelKit(id) {
  return request(`/api/kits/${id}/cancel`, { method: 'POST', body: '{}' });
}
