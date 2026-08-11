export class AppError extends Error {
  constructor(message, statusCode = 400, code = statusCode, data = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.data = data;
  }
}
