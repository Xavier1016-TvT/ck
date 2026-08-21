import { request } from './client';

export function fetchSuppliers(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/suppliers?${q}`);
}

export function createSupplier(body) {
  return request('/api/suppliers', { method: 'POST', body: JSON.stringify(body) });
}

export function updateSupplier(id, body) {
  return request(`/api/suppliers/${id}`, { method: 'PUT', body: JSON.stringify(body) });
}
