import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { getLogSessionId } from './log-context';

interface LogEntry {
  time: string;
  level: LogLevel;
  pid: number;
  sessionId: string | null;
  context?: string;
  message: unknown;
  trace?: string;
  meta?: unknown[];
}

export class FileJsonLogger extends ConsoleLogger {
  private readonly appLogPath: string;
  private readonly errorLogPath: string;

  constructor(logDir = 'logs') {
    super();
    const resolvedLogDir = resolve(logDir);
    mkdirSync(resolvedLogDir, { recursive: true });
    this.appLogPath = resolve(resolvedLogDir, 'app.log');
    this.errorLogPath = resolve(resolvedLogDir, 'error.log');
  }

  override log(message: unknown, ...optionalParams: unknown[]): void {
    super.log(this.withSessionId(message), ...optionalParams);
    this.write('log', message, optionalParams);
  }

  override error(message: unknown, ...optionalParams: unknown[]): void {
    super.error(this.withSessionId(message), ...optionalParams);
    this.write('error', message, optionalParams);
  }

  override warn(message: unknown, ...optionalParams: unknown[]): void {
    super.warn(this.withSessionId(message), ...optionalParams);
    this.write('warn', message, optionalParams);
  }

  override debug(message: unknown, ...optionalParams: unknown[]): void {
    super.debug(this.withSessionId(message), ...optionalParams);
    this.write('debug', message, optionalParams);
  }

  override verbose(message: unknown, ...optionalParams: unknown[]): void {
    super.verbose(this.withSessionId(message), ...optionalParams);
    this.write('verbose', message, optionalParams);
  }

  override fatal(message: unknown, ...optionalParams: unknown[]): void {
    super.fatal(this.withSessionId(message), ...optionalParams);
    this.write('fatal', message, optionalParams);
  }

  private withSessionId(message: unknown): unknown {
    const sessionId = getLogSessionId();
    if (typeof message !== 'string') {
      return { sessionId, message: this.normalizeMessage(message) };
    }

    try {
      const parsed = JSON.parse(message) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify({ sessionId, ...parsed });
      }
    } catch {
      // Plain-text log message.
    }
    return `[sessionId=${sessionId ?? 'null'}] ${message}`;
  }

  private write(level: LogLevel, message: unknown, optionalParams: unknown[]): void {
    const context = this.pickContext(optionalParams);
    const trace = level === 'error' || level === 'fatal' ? this.pickTrace(optionalParams) : undefined;
    const entry: LogEntry = {
      time: this.formatLocalTime(new Date()),
      level,
      pid: process.pid,
      sessionId: getLogSessionId(),
      context,
      message: this.normalizeMessage(message),
      trace,
      meta: optionalParams.length > 0 ? optionalParams : undefined,
    };
    const line = `${JSON.stringify(entry)}\n`;
    appendFileSync(this.appLogPath, line, 'utf-8');
    if (level === 'error' || level === 'fatal') {
      appendFileSync(this.errorLogPath, line, 'utf-8');
    }
  }

  private formatLocalTime(date: Date): string {
    const pad = (value: number, length = 2) => String(value).padStart(length, '0');
    const beijingDate = new Date(date.getTime() + 8 * 60 * 60 * 1000);

    return [
      `${beijingDate.getUTCFullYear()}-${pad(beijingDate.getUTCMonth() + 1)}-${pad(beijingDate.getUTCDate())}`,
      `T${pad(beijingDate.getUTCHours())}:${pad(beijingDate.getUTCMinutes())}:${pad(beijingDate.getUTCSeconds())}`,
      `.${pad(beijingDate.getUTCMilliseconds(), 3)}+08:00`,
    ].join('');
  }

  private normalizeMessage(message: unknown): unknown {
    if (message instanceof Error) {
      return { name: message.name, message: message.message, stack: message.stack };
    }
    return message;
  }

  private pickContext(optionalParams: unknown[]): string | undefined {
    const last = optionalParams.at(-1);
    return typeof last === 'string' ? last : undefined;
  }

  private pickTrace(optionalParams: unknown[]): string | undefined {
    const first = optionalParams[0];
    return typeof first === 'string' && first.includes('\n') ? first : undefined;
  }
}
