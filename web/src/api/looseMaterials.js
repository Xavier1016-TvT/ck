import { request } from './client';
const base = '/api/loose-materials';
export const listLoose = (filters = {}) => request(`${base}?${new URLSearchParams(Object.entries(filters).filter(([,v]) => v !== undefined && v !== ''))}`);
export const listZones = () => request(`${base}/zones`);
export const saveZone = (body, id) => request(`${base}/zones${id ? '/'+id : ''}`, { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
export const saveLoose = (body, id) => request(`${base}${id ? '/'+id : ''}`, { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
export const looseSummary = (id) => request(`${base}/summary/${id}`);
export const looseLogs = (filters) => request(`${base}/logs?${new URLSearchParams(filters)}`);
