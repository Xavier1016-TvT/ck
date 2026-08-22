import { request } from './client';

export function fetchWorkbench() {
  return request('/api/workbench');
}
