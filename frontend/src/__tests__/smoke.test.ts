import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {DEFAULT_API_URL, fetchHealth, getApiBaseUrl} from '@/lib/api';

function readMessages(locale: 'en' | 'de'): unknown {
  const path = fileURLToPath(new URL(`../../messages/${locale}.json`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) {
    return [prefix];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, nested]) =>
    flattenKeys(nested, prefix === '' ? key : `${prefix}.${key}`)
  );
}

describe('locale messages', () => {
  it('keeps the same key set in en.json and de.json', () => {
    const enKeys = flattenKeys(readMessages('en')).sort();
    const deKeys = flattenKeys(readMessages('de')).sort();

    expect(enKeys.length).toBeGreaterThan(0);
    expect(deKeys).toEqual(enKeys);
  });

  it('has only non-empty string values', () => {
    for (const locale of ['en', 'de'] as const) {
      const entries = Object.entries(readMessages(locale) as Record<string, Record<string, string>>);
      for (const [, group] of entries) {
        for (const value of Object.values(group)) {
          expect(typeof value).toBe('string');
          expect(value.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe('api client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('falls back to the local backend URL by default', () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');

    expect(DEFAULT_API_URL).toBe('http://localhost:8000');
    expect(getApiBaseUrl()).toBe(DEFAULT_API_URL);
  });

  it('normalises NEXT_PUBLIC_API_URL without a trailing slash', () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test/');

    expect(getApiBaseUrl()).toBe('https://api.example.test');
  });

  it('parses a successful health response', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({status: 'ok'}), {status: 200}));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchHealth()).resolves.toEqual({status: 'ok'});
    expect(fetchMock).toHaveBeenCalledWith(
      `${DEFAULT_API_URL}/api/health`,
      expect.objectContaining({cache: 'no-store'})
    );
  });

  it('rejects error statuses and malformed payloads', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('unavailable', {status: 503})));
    await expect(fetchHealth()).rejects.toThrow('503');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({status: 1}), {status: 200})));
    await expect(fetchHealth()).rejects.toThrow('Unexpected health response');
  });
});
