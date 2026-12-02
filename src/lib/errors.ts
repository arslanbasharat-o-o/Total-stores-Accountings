/**
 * Shared application error type.
 * Kept in a dependency-free module so services and scripts can throw it
 * without importing request-bound API helpers.
 */
export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, message: string, code = "error", details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}