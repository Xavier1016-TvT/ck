import { request } from './client';

export function fetchMaterials(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value));
    }
  });
  const qs = query.toString();
  return request(`/api/materials${qs ? `?${qs}` : ''}`);
}

export function createMaterial(payload) {
  return request('/api/materials', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateMaterial(id, payload) {
  return request(`/api/materials/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function deleteMaterial(id) {
  return request(`/api/materials/${id}`, {
    method: 'DELETE',
  });
}

export function importMaterials(items) {
  return request('/api/materials/import', {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
}
