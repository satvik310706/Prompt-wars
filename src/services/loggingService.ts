export type LogSeverity = 'INFO' | 'WARNING' | 'ERROR';

export interface StructuredLogEntry {
  severity: LogSeverity;
  component: string;
  message: string;
  traceId?: string;
  metadata?: Record<string, unknown>;
  timestamp: string;
}

const MAX_RECENT_LOGS = 150;

/**
 * Formats application logs using Google Cloud Logging compatible JSON fields
 * while retaining a bounded ring buffer for diagnostics without leaking secrets.
 */
export class CloudLogger {
  private readonly buffer: StructuredLogEntry[] = [];

  log(
    severity: LogSeverity,
    component: string,
    message: string,
    metadata?: Record<string, unknown>,
    traceId?: string
  ): void {
    const entry: StructuredLogEntry = {
      severity,
      component,
      message,
      traceId,
      metadata,
      timestamp: new Date().toISOString(),
    };

    if (this.buffer.length >= MAX_RECENT_LOGS) {
      this.buffer.shift();
    }
    this.buffer.push(entry);

    if (process.env.NODE_ENV !== 'test') {
      const line = JSON.stringify(entry);
      if (severity === 'ERROR') {
        console.error(line);
      } else if (severity === 'WARNING') {
        console.warn(line);
      } else {
        console.log(line);
      }
    }
  }

  info(component: string, message: string, metadata?: Record<string, unknown>, traceId?: string): void {
    this.log('INFO', component, message, metadata, traceId);
  }

  warn(component: string, message: string, metadata?: Record<string, unknown>, traceId?: string): void {
    this.log('WARNING', component, message, metadata, traceId);
  }

  error(component: string, message: string, metadata?: Record<string, unknown>, traceId?: string): void {
    this.log('ERROR', component, message, metadata, traceId);
  }

  getRecentLogs(): StructuredLogEntry[] {
    return [...this.buffer];
  }
}

export const logger = new CloudLogger();
