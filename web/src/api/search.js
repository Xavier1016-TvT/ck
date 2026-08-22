import { request } from './client';

export function fetchGlobalSearch(q) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  return request(`/api/search?${params}`);
}
