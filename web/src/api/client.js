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

  const res = await fetch(path, {
    ...options,
    headers,
  });

  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error('服务器响应异常');
  }

  if (body.code !== 0) {
    const err = new Error(body.message || '请求失败');
    err.code = body.code;
    err.status = res.status;
    err.data = body.data ?? null;
    throw err;
  }

  return body.data;
}
