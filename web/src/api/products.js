import { request } from './client';

export function fetchProducts(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/products?${q}`);
}

export function fetchProduct(id) {
  return request(`/api/products/${id}`);
}

export function suggestProductCode(payload = {}) {
  return request('/api/products/suggest-code', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function suggestPcbMaterial(payload = {}) {
  return request('/api/products/suggest-pcb', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createProduct(body) {
  return request('/api/products', { method: 'POST', body: JSON.stringify(body) });
}

export function updateProduct(id, body) {
  return request(`/api/products/${id}`, { method: 'PUT', body: JSON.stringify(body) });
}

export function updateProductKnowledge(id, body) {
  return request(`/api/products/${id}/knowledge`, {
    method: 'PUT',
    body: JSON.stringify(body || {}),
  });
}

export function updateProductComponents(id, body) {
  return request(`/api/products/${id}/components`, {
    method: 'PUT',
    body: JSON.stringify(body || {}),
  });
}

export function deleteProduct(id) {
  return request(`/api/products/${id}`, { method: 'DELETE' });
}
