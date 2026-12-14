type UnknownRecord = Record<string, unknown>;

export interface DispatchScanErrorDetails {
  readonly errorName: string;
  readonly errorMessage: string;
  readonly errorCode?: string;
  readonly databaseCode?: string;
  readonly stack?: string;
}

function asRecord(value: unknown): UnknownRecord | undefined {
  return value && typeof value === 'object' ? (value as UnknownRecord) : undefined;
}

function safeCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : undefined;
}

function redact(value: string): string {
  return value
    .replace(/\b(postgres(?:ql)?|redis):\/\/[^\s"'<>@]+@/gi, '$1://[redacted]@')
    .replace(/\bBearer\s+[^\s"']+/gi, 'Bearer [redacted]')
    .replace(
      /\b(DATABASE_URL|REDIS_URL|DB_TEST_URL|REDIS_TEST_URL)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1=[redacted]',
    )
    .replace(
      /\b(password|token|secret|api[_-]?key|authorization|cookie)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1=[redacted]',
    )
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted JWT]');
}

export function describeDispatchScanError(error: unknown): DispatchScanErrorDetails {
  const record = asRecord(error);
  const metadata = asRecord(record?.meta);
  const driver = asRecord(metadata?.driverAdapterError);
  const driverCause = asRecord(driver?.cause);
  const cause = asRecord(record?.cause);
  const message =
    typeof record?.message === 'string'
      ? record.message
      : typeof error === 'string'
        ? error
        : 'Unknown dispatch scan failure.';
  const stack = typeof record?.stack === 'string' ? record.stack : undefined;
  const errorCode = safeCode(record?.code);
  const databaseCode = safeCode(driverCause?.originalCode ?? cause?.code);
  const safeStack = stack
    ? redact(stack.split(/\r?\n/).slice(0, 8).join('\n')).slice(0, 1800)
    : undefined;
  const details: DispatchScanErrorDetails = {
    errorName:
      typeof record?.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(record.name)
        ? record.name
        : 'UnknownError',
    errorMessage: redact(message).slice(0, 600),
    ...(errorCode ? { errorCode } : {}),
    ...(databaseCode ? { databaseCode } : {}),
    ...(safeStack ? { stack: safeStack } : {}),
  };
  return details;
}
