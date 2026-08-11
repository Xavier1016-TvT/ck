import { AppError } from '../utils/AppError.js';

export function notFoundHandler(req, _res, next) {
  next(new AppError(`接口不存在: ${req.method} ${req.path}`, 404));
}

export function errorHandler(err, _req, res, _next) {
  const statusCode = err.statusCode || 500;
  const code = err.code || statusCode;
  const message = err.message || '服务器内部错误';

  if (statusCode >= 500) {
    console.error('[error]', err);
  }

  res.status(statusCode).json({
    code: typeof code === 'number' ? code : statusCode,
    message,
    data: err.data ?? null,
  });
}
