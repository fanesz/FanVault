import type { APIFieldError } from "@types";

export type ApiErrorOptions = {
  status?: number;
  errors?: APIFieldError[];
  response?: unknown;
};

export class ApiError extends Error {
  status?: number;
  errors: APIFieldError[];
  response?: unknown;

  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.name = "ApiError";
    this.status = options.status;
    this.errors = options.errors ?? [];
    this.response = options.response;
  }
}

export function getApiErrorMessage(error: unknown, fallback = "Something went wrong"): string {
  if (error instanceof ApiError) {
    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return fallback;
}
