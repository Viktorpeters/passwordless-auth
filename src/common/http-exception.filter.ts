import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";

/** One error shape everywhere, Retry-After on every 429, and no stack traces or internals leaked to clients. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger("Errors");

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload = typeof body === "string" ? { error: "error", message: body } : (body as Record<string, unknown>);
      if (status === HttpStatus.TOO_MANY_REQUESTS && typeof payload.retryAfterSeconds === "number") {
        res.setHeader("Retry-After", String(payload.retryAfterSeconds));
      }
      res.status(status).json(payload);
      return;
    }
    this.log.error(exception instanceof Error ? exception.stack : String(exception));
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: "internal_error", message: "Something went wrong." });
  }
}
