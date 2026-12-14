import { describe, expect, it } from 'vitest';
import { describeDispatchScanError } from '../src/dispatch-scan-diagnostics.js';

describe('dispatch scan error diagnostics', () => {
  it('preserves Prisma and database codes while redacting credentials from messages and stacks', () => {
    const error = Object.assign(
      new Error(
        'connect to postgresql://agent:db-secret@127.0.0.1:5432/agentflow with Authorization: Bearer access-secret',
      ),
      {
        code: 'P2021',
        meta: {
          driverAdapterError: {
            cause: { originalCode: '42P01' },
          },
        },
      },
    );
    error.stack = `${error.name}: ${error.message}\n    at query (REDIS_URL=redis://user:redis-secret@localhost:6379/0)`;

    const details = describeDispatchScanError(error);

    expect(details).toMatchObject({
      errorName: 'Error',
      errorCode: 'P2021',
      databaseCode: '42P01',
    });
    expect(details.errorMessage).toContain('postgresql://[redacted]@127.0.0.1:5432/agentflow');
    expect(details.errorMessage).toContain('Authorization=[redacted]');
    expect(details.stack).toContain('REDIS_URL=[redacted]');
    expect(details.errorMessage).not.toContain('db-secret');
    expect(details.errorMessage).not.toContain('access-secret');
    expect(details.stack).not.toContain('redis-secret');
  });

  it('returns bounded diagnostics for non-Error values', () => {
    expect(describeDispatchScanError('authorization=hidden')).toEqual({
      errorName: 'UnknownError',
      errorMessage: 'authorization=[redacted]',
    });
  });
});
