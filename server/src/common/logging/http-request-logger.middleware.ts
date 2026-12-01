import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { bindLogContext, getLogSessionId, runWithLogContext } from './log-context';

@Injectable()
export class HttpRequestLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger(HttpRequestLoggerMiddleware.name);

  use(request: Request, response: Response, next: NextFunction): void {
    runWithLogContext(this.extractSessionId(request), () => {
      const startedAt = Date.now();

      response.on('finish', bindLogContext(() => {
        const durationMs = Date.now() - startedAt;
        const message = JSON.stringify({
          event: 'http_request',
          sessionId: getLogSessionId(),
          method: request.method,
          path: request.originalUrl,
          statusCode: response.statusCode,
          durationMs,
          contentLength: response.getHeader('content-length') ?? null,
        });

        if (response.statusCode >= 500) {
          this.logger.error(message);
        } else if (response.statusCode >= 400) {
          this.logger.warn(message);
        } else {
          this.logger.log(message);
        }
      }));

      next();
    });
  }

  private extractSessionId(request: Request): string | null {
    const bodySessionId = this.normalizeSessionId(
      (request.body as { sessionId?: unknown } | undefined)?.sessionId,
    );
    if (bodySessionId) return bodySessionId;

    const headerSessionId = this.normalizeSessionId(request.header('x-session-id'));
    if (headerSessionId) return headerSessionId;

    const match = request.originalUrl.match(/\/chat\/sessions\/([^/?]+)(?:[/?]|$)/);
    if (!match?.[1]) return null;
    try {
      return this.normalizeSessionId(decodeURIComponent(match[1]));
    } catch {
      return this.normalizeSessionId(match[1]);
    }
  }

  private normalizeSessionId(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const normalized = value.trim();
    return normalized || null;
  }
}
