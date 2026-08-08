import { request } from './client';

function withQuery(path, params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
  });
  const qs = query.toString();
  return `${path}${qs ? `?${qs}` : ''}`;
}

export function fetchUsers(params) {
  return request(withQuery('/api/users', params));
}

export function createUser(payload) {
  return request('/api/users', { method: 'POST', body: JSON.stringify(payload) });
}

export function updateUser(id, payload) {
  return request(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
}

export function resetUserPassword(id, payload) {
  return request(`/api/users/${id}/reset-password`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteUser(id) {
  return request(`/api/users/${id}`, { method: 'DELETE' });
}
