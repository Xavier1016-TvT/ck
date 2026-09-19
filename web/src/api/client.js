import { invalidateData, mutationTopics } from '../workspace/dataInvalidation';

const TOKEN_KEY = 'smt_inventory_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

/**
 * 统一请求封装
 * 开发环境走 Vite 代理 /api → localhost:3001
 */
export async function request(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  const token = getToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res;
  try {
    res = await fetch(path, {
      ...options,
      headers,
    });
  } catch {
    const err = new Error('连不上后端，请稍后重试');
    err.offline = true;
    throw err;
  }

  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(res.status >= 500 ? '后端暂时不可用，请稍后重试' : '服务器响应异常');
  }

  if (!body || typeof body !== 'object') {
    throw new Error('服务器响应异常');
  }

  if (body.code !== 0) {
    const err = new Error(body.message || '请求失败');
    err.code = body.code;
    err.status = res.status;
    err.data = body.data ?? null;
    throw err;
  }

  if (res.ok) {
    let payload = {};
    try { payload = typeof options.body === 'string' ? JSON.parse(options.body) : {}; } catch { /* non-JSON upload */ }
    invalidateData(mutationTopics(path, options.method, body.data, payload));
  }
  return body.data;
}
