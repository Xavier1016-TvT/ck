import { request } from './client';

export function fetchPurchases(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/purchases?${q}`);
}

export function fetchPurchase(id) {
  return request(`/api/purchases/${id}`);
}

export function createPurchase(body) {
  return request('/api/purchases', { method: 'POST', body: JSON.stringify(body) });
}

export function updatePurchase(id, body) {
  return request(`/api/purchases/${id}`, { method: 'PUT', body: JSON.stringify(body) });
}

export function setPurchaseStatus(id, status) {
  return request(`/api/purchases/${id}/status`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  });
}

export function receivePurchase(id) {
  return request(`/api/purchases/${id}/receive`, { method: 'POST', body: '{}' });
}

export function createPurchaseReceipt(id, body) {
  return request(`/api/purchases/${id}/receipts`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function confirmPurchaseReceipt(id, receiptId, body = {}) {
  return request(`/api/purchases/${id}/receipts/${receiptId}/confirm`, {
    method: 'POST',
    body: JSON.stringify(body || {}),
  });
}

export function savePurchaseReceiptDraft(id, receiptId, body = {}) {
  return request(`/api/purchases/${id}/receipts/${receiptId}`, {
    method: 'PUT',
    body: JSON.stringify(body || {}),
  });
}

export function fetchPurchaseRequests(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  });
  return request(`/api/purchases/requests?${q}`);
}

export function fetchPurchaseRequest(id) {
  return request(`/api/purchases/requests/${id}`);
}

export function closePurchaseRequest(id) {
  return request(`/api/purchases/requests/${id}/close`, { method: 'POST', body: '{}' });
}
