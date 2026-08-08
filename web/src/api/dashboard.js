import { request } from './client';

export function fetchDashboard() {
  return request('/api/dashboard');
}
