import { request } from './client';

export function fetchCategories() {
  return request('/api/meta/categories');
}
