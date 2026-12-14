import { describe, expect, it } from 'vitest';
import { serializeVector } from '../src/vector.js';

describe('serializeVector', () => {
  it('serializes finite values for a parameterized vector query', () => {
    expect(serializeVector([1, -0, 0.25])).toBe('[1,0,0.25]');
  });

  it('rejects empty, oversized, and non-finite vectors', () => {
    expect(() => serializeVector([])).toThrow('between 1 and 16000');
    expect(() => serializeVector([Number.NaN])).toThrow('finite numbers');
    expect(() => serializeVector([Number.POSITIVE_INFINITY])).toThrow('finite numbers');
    expect(() => serializeVector(Array.from({ length: 16_001 }, () => 1))).toThrow(
      'between 1 and 16000',
    );
  });
});
