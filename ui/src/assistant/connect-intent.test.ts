import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectIntent } from './connect-intent.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  connectIntent.take();
  vi.useRealTimers();
});

describe('«Conectar asistente» leads straight to the steps, once and soon', () => {
  it('is taken once by the piece that shows the steps', () => {
    connectIntent.want();
    expect(connectIntent.take()).toBe(true);
    expect(connectIntent.take()).toBe(false);
  });

  it('expires: a page that shows no steps never opens them much later', () => {
    connectIntent.want();
    vi.advanceTimersByTime(10_000);
    expect(connectIntent.take()).toBe(false);
  });
});
