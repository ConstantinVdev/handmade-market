import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {DEFAULT_API_URL} from '@/lib/api';
import {
  ACCESS_TOKEN_STORAGE_KEY,
  REFRESH_TOKEN_STORAGE_KEY,
  authorizedFetch,
  buildOAuthAuthorizeUrl,
  clearStoredTokens,
  loginWithPassword,
  readStoredTokens,
  registerAccount,
  storeTokens
} from '@/lib/auth';

function createMemoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length(): number {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => {
      entries.delete(key);
    },
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    }
  };
}

function installFakeWindow(): Storage {
  const localStorage = createMemoryStorage();
  const events = new EventTarget();
  vi.stubGlobal('window', {
    localStorage,
    dispatchEvent: (event: Event) => events.dispatchEvent(event),
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
      events.addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
      events.removeEventListener(type, listener)
  });
  return localStorage;
}

function tokenResponse(status = 200): Response {
  return new Response(
    JSON.stringify({access_token: 'fresh-access', refresh_token: 'fresh-refresh', token_type: 'bearer', expires_in: 900}),
    {status}
  );
}

function readMessages(locale: 'en' | 'de'): Record<string, Record<string, string>> {
  const path = fileURLToPath(new URL(`../../messages/${locale}.json`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, string>>;
}

describe('auth locale messages', () => {
  const requiredKeys: Record<string, string[]> = {
    Header: ['authNavLabel', 'login', 'register', 'logout', 'myShop'],
    Auth: ['emailLabel', 'passwordLabel', 'orDivider', 'networkError'],
    Login: [
      'title',
      'subtitle',
      'submit',
      'submitting',
      'invalidCredentials',
      'genericError',
      'oauthGoogle',
      'oauthMeta',
      'oauthNotConfigured',
      'oauthProcessing'
    ],
    Register: ['title', 'gdprLabel', 'marketingLabel', 'submit', 'emailTaken'],
    MasterShop: [
      'title',
      'nameLabel',
      'slugLabel',
      'bioLabel',
      'returnPolicyLabel',
      'tabEn',
      'tabDe',
      'legalNameLabel',
      'legalAddressLabel',
      'vatIdLabel',
      'save',
      'saved'
    ]
  };

  it('defines every auth key in both locales', () => {
    for (const locale of ['en', 'de'] as const) {
      const messages = readMessages(locale);
      for (const [namespace, keys] of Object.entries(requiredKeys)) {
        expect(Object.keys(messages[namespace]).sort(), `${locale}.${namespace}`).toEqual(
          expect.arrayContaining(keys)
        );
      }
    }
  });

  it('keeps the new auth namespaces identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    for (const namespace of Object.keys(requiredKeys)) {
      expect(Object.keys(de[namespace]).sort(), namespace).toEqual(Object.keys(en[namespace]).sort());
    }
  });
});

describe('auth token storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('stores, reads and clears the token pair', () => {
    const storage = installFakeWindow();

    storeTokens({access_token: 'access-1', refresh_token: 'refresh-1'});
    expect(storage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBe('access-1');
    expect(storage.getItem(REFRESH_TOKEN_STORAGE_KEY)).toBe('refresh-1');
    expect(readStoredTokens()).toEqual({accessToken: 'access-1', refreshToken: 'refresh-1'});

    clearStoredTokens();
    expect(readStoredTokens()).toBeNull();
    expect(storage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
  });

  it('treats a half-written pair as a guest session', () => {
    const storage = installFakeWindow();
    storage.setItem(ACCESS_TOKEN_STORAGE_KEY, 'access-1');

    expect(readStoredTokens()).toBeNull();
  });
});

describe('auth requests', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('posts credentials to /api/auth/login and stores the returned pair', async () => {
    installFakeWindow();
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');
    const fetchMock = vi.fn().mockResolvedValue(tokenResponse());
    vi.stubGlobal('fetch', fetchMock);

    await loginWithPassword({
      email: 'maker@example.test',
      password: 'secret-123',
      deviceInfo: 'vitest'
    });

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/auth/login`);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      email: 'maker@example.test',
      password: 'secret-123',
      device_info: 'vitest'
    });
    expect(readStoredTokens()).toEqual({accessToken: 'fresh-access', refreshToken: 'fresh-refresh'});
  });

  it('posts the GDPR flags to /api/auth/register', async () => {
    installFakeWindow();
    const fetchMock = vi.fn().mockResolvedValue(tokenResponse(201));
    vi.stubGlobal('fetch', fetchMock);

    await registerAccount({
      email: 'buyer@example.test',
      password: 'secret-123',
      gdprAccepted: true,
      marketingOptIn: false
    });

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/auth/register`);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      email: 'buyer@example.test',
      password: 'secret-123',
      gdpr_accepted: true,
      marketing_opt_in: false
    });
  });

  it('rotates the token pair on 401 and retries the request once', async () => {
    installFakeWindow();
    storeTokens({access_token: 'expired', refresh_token: 'refresh-1'});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, {status: 401}))
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(new Response(JSON.stringify({status: 'ok'}), {status: 200}));
    vi.stubGlobal('fetch', fetchMock);

    const response = await authorizedFetch('/api/shops/me');

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/shops/me`);
    expect((fetchMock.mock.calls[0][1].headers as Headers).get('Authorization')).toBe('Bearer expired');
    expect(fetchMock.mock.calls[1][0]).toBe(`${DEFAULT_API_URL}/api/auth/refresh`);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toMatchObject({
      refresh_token: 'refresh-1'
    });
    expect((fetchMock.mock.calls[2][1].headers as Headers).get('Authorization')).toBe(
      'Bearer fresh-access'
    );
    expect(readStoredTokens()).toEqual({accessToken: 'fresh-access', refreshToken: 'fresh-refresh'});
  });

  it('drops the stored tokens when the refresh is rejected', async () => {
    installFakeWindow();
    storeTokens({access_token: 'expired', refresh_token: 'refresh-1'});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, {status: 401}))
      .mockResolvedValueOnce(new Response(JSON.stringify({detail: 'Invalid refresh token'}), {status: 401}));
    vi.stubGlobal('fetch', fetchMock);

    const response = await authorizedFetch('/api/shops/me');

    expect(response.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(readStoredTokens()).toBeNull();
  });

  it('does not refresh when there is no stored session', async () => {
    installFakeWindow();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {status: 401}));
    vi.stubGlobal('fetch', fetchMock);

    const response = await authorizedFetch('/api/auth/me');

    expect(response.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('oauth authorize url', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns null when the provider client id is missing', () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', '');

    expect(buildOAuthAuthorizeUrl('google', 'http://localhost:3000/en/login')).toBeNull();
  });

  it('builds the provider url with the redirect uri and provider state', () => {
    vi.stubEnv('NEXT_PUBLIC_META_CLIENT_ID', 'meta-client');

    const url = buildOAuthAuthorizeUrl('meta', 'http://localhost:3000/de/login');

    expect(url).not.toBeNull();
    expect(url ?? '').toContain('client_id=meta-client');
    expect(url ?? '').toContain('state=meta');
    expect(url ?? '').toContain(encodeURIComponent('http://localhost:3000/de/login'));
  });
});

