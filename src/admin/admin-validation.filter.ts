import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';

// The global ValidationPipe answers 400 with Nest's usual body. On /admin/*
// the contract also wants a code, so the web app can tell a bad request apart
// without reading the message
@Catch(BadRequestException)
export class AdminValidationFilter implements ExceptionFilter {
  catch(exception: BadRequestException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const body = exception.getResponse();
    const payload =
      typeof body === 'string'
        ? { statusCode: 400, message: body, error: 'Bad Request' }
        : (body as Record<string, unknown>);

    response
      .status(exception.getStatus())
      .json({ ...payload, code: payload.code ?? 'VALIDATION_FAILED' });
  }
}
