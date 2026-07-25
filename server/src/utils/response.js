export function ok(res, data = null, message = 'ok') {
  return res.json({ code: 0, message, data });
}

export function fail(res, message, code = 400, statusCode = 400) {
  return res.status(statusCode).json({ code, message, data: null });
}
