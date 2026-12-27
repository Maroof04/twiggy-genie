export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);

export const unauthorized = (code = "UNAUTHORIZED", message = "Authentication required") =>
  new AppError(401, code, message);

export const forbidden = (code = "FORBIDDEN", message = "Access denied") =>
  new AppError(403, code, message);

export const notFound = (code = "NOT_FOUND", message = "Resource not found") =>
  new AppError(404, code, message);

export const conflict = (code = "CONFLICT", message = "Resource conflict") =>
  new AppError(409, code, message);

export const gone = (code = "EXPIRED", message = "Resource has expired") =>
  new AppError(410, code, message);

export const unprocessable = (code = "GUARDRAIL_VIOLATION", message = "Request violates business rules", details?: unknown) =>
  new AppError(422, code, message, details);

export const tooManyRequests = (code = "RATE_LIMITED", message = "Too many requests") =>
  new AppError(429, code, message);
