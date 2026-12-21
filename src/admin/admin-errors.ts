import { HttpException, HttpStatus } from '@nestjs/common';

// The contract's ErrorCode values used so far. The web app reacts to the code,
// not the message
export type AdminErrorCode =
  | 'VALIDATION_FAILED'
  | 'INVALID_CREDENTIALS'
  | 'TWO_FACTOR_INVALID'
  | 'SESSION_EXPIRED'
  | 'UNAUTHENTICATED'
  | 'STAFF_DISABLED'
  | 'ROLE_FORBIDDEN'
  | 'IP_NOT_ALLOWED'
  | 'ALREADY_ENROLLED'
  | 'RATE_LIMITED';

const ERROR_NAMES: Partial<Record<HttpStatus, string>> = {
  [HttpStatus.UNAUTHORIZED]: 'Unauthorized',
  [HttpStatus.FORBIDDEN]: 'Forbidden',
  [HttpStatus.CONFLICT]: 'Conflict',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Too Many Requests',
};

// Nest's usual error body, { statusCode, message, error }, plus the contract's code
export class AdminError extends HttpException {
  constructor(status: HttpStatus, code: AdminErrorCode, message: string) {
    super(
      {
        statusCode: status,
        message,
        error: ERROR_NAMES[status] ?? 'Error',
        code,
      },
      status,
    );
  }
}

export const unauthenticated = (message = 'Sign in to continue') =>
  new AdminError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', message);
