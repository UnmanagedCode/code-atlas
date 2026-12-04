import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';

describe('api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a 200 whose body is not JSON is an ApiError, never null data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })));
    await expect(api.atlases()).rejects.toBeInstanceOf(ApiError);
  });
});
