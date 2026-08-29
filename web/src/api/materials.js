import { request } from './client';

export function fetchMaterials(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, Array.isArray(value) ? value.join(',') : String(value));
    }
  });
  const qs = query.toString();
  return request(`/api/materials${qs ? `?${qs}` : ''}`);
}

export function fetchMaterialFilterOptions(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value));
    }
  });
  const qs = query.toString();
  return request(`/api/materials/filter-options${qs ? `?${qs}` : ''}`);
}

export function fetchMaterial(id) {
  return request(`/api/materials/${id}`);
}

export function updateMaterialKnowledge(id, payload) {
  return request(`/api/materials/${id}/knowledge`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function fetchMaterialBomRefs(id) {
  return request(`/api/materials/${id}/bom-refs`);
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

export function suggestMaterialCode(payload) {
  return request('/api/materials/suggest-code', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function checkMaterialCode(payload) {
  return request('/api/materials/check-code', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function checkSimilarMaterial(payload) {
  return request('/api/materials/check-similar', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchMaterialConfusion(id) {
  return request(`/api/materials/${id}/confusion`);
}

export function markMaterialConfusion(id, relatedMaterialId, status = 'confused') {
  return request(`/api/materials/${id}/confusion`, {
    method: 'POST',
    body: JSON.stringify({ relatedMaterialId, status }),
  });
}

export function removeMaterialConfusion(id, relatedMaterialId) {
  return request(`/api/materials/${id}/confusion/${relatedMaterialId}`, {
    method: 'DELETE',
  });
}

export function lookupMaterialConfusion(materialIds) {
  return request('/api/materials/confusion/lookup', {
    method: 'POST',
    body: JSON.stringify({ materialIds }),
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
