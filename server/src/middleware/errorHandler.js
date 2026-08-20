import { AppError } from '../utils/AppError.js';

export function notFoundHandler(req, _res, next) {
  next(new AppError(`接口不存在: ${req.method} ${req.path}`, 404));
}

export function errorHandler(err, _req, res, _next) {
  const isFk =
    err?.errcode === 787 ||
    String(err?.errstr || '').includes('constraint') ||
    /foreign key/i.test(String(err?.message || ''));
  const statusCode = err.statusCode || (isFk ? 400 : 500);
  const code = err.code || statusCode;
  const message = isFk && !err.statusCode
    ? '该资料仍被其他单据/档案引用，不能删除'
    : err.message || '服务器内部错误';

  if (statusCode >= 500) {
    console.error('[error]', err);
  } else {
    console.warn(`[api] ${statusCode} ${message}`);
  }

  res.status(statusCode).json({
    code: typeof code === 'number' ? code : statusCode,
    message,
    data: err.data ?? null,
  });
}
