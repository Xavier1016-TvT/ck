import { request } from './client';

export function fetchWorkbench(params = {}) {
  const q = new URLSearchParams();
  if (params.woStatus) q.set('woStatus', params.woStatus);
  if (params.woFilter) q.set('woFilter', params.woFilter);
  const qs = q.toString();
  return request(`/api/workbench${qs ? `?${qs}` : ''}`);
}
