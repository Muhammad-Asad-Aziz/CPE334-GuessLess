import pino from 'pino';
import { getConfig } from '../config/index';

export interface CreateLoggerOptions {
  level?: string;
  destination?: pino.DestinationStream;
}

const REDACT_CONFIG = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'password',
    'passwordHash',
    'token',
    'secret',
    '*.password',
    '*.passwordHash',
    '*.token',
    '*.secret',
  ],
  censor: '[REDACTED]',
};

/**
 * Creates a Pino logger instance with production redaction rules and ISO timestamps.
 */
export function createLogger(options: CreateLoggerOptions = {}): pino.Logger {
  const pinoOptions: pino.LoggerOptions = {
    level: options.level ?? getConfig().LOG_LEVEL,
    redact: REDACT_CONFIG,
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  return options.destination ? pino(pinoOptions, options.destination) : pino(pinoOptions);
}

export const logger = createLogger();
