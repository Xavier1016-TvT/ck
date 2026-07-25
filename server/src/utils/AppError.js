export class AppError extends Error {
  constructor(message, statusCode = 400, code = statusCode) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
