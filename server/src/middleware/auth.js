import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { AppError } from '../utils/AppError.js';

/**
 * 校验 JWT，将用户信息挂到 req.user
 * 业务路由后续挂载；本步仅提供中间件骨架
 */
export function authenticate(req, _res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next(new AppError('未登录或令牌无效', 401));
  }

  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    req.user = {
      id: payload.id,
      username: payload.username,
      role: payload.role,
      displayName: payload.displayName,
    };
    return next();
  } catch {
    return next(new AppError('登录已过期，请重新登录', 401));
  }
}

/** 角色校验：authorize('admin', 'warehouse') */
export function authorize(...roles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError('未登录', 401));
    }
    if (roles.length && !roles.includes(req.user.role)) {
      return next(new AppError('无权限执行此操作', 403));
    }
    return next();
  };
}

export function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
      displayName: user.display_name ?? user.displayName,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}
