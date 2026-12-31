import {getApiBaseUrl} from '@/lib/api';

export const ACCESS_TOKEN_STORAGE_KEY = 'handmade-market.access-token';
export const REFRESH_TOKEN_STORAGE_KEY = 'handmade-market.refresh-token';
export const AUTH_STATE_EVENT = 'handmade-market:auth-state-changed';

export type UserRole = 'superadmin' | 'master' | 'buyer';
export type OAuthProvider = 'google' | 'meta';

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type?: string;
  expires_in?: number;
}

export interface AuthUser {
  id: number;
  email: string;
  role: UserRole;
  is_active: boolean;
  marketing_opt_in: boolean;
  created_at: string;
}

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

export type LocalizedText = Record<string, string>;

export interface ShopProfile {
  id: number;
  slug: string;
  name: string;
  bio: LocalizedText;
  return_policy: LocalizedText;
  legal_name: string | null;
  legal_address: string | null;
  vat_id: string | null;
  is_verified: boolean;
  created_at: string;
  updated_at: string;
}

export interface ShopUpsertInput {
  slug: string;
  name: string;
  bio: LocalizedText;
  return_policy: LocalizedText;
  legal_name: string | null;
  legal_address: string | null;
  vat_id: string | null;
}

export interface RegisterInput {
  email: string;
  password: string;
  gdprAccepted: boolean;
  marketingOptIn: boolean;
}

export interface LoginInput {
  email: string;
  password: string;
  deviceInfo?: string;
}

export interface OAuthCallbackInput {
  code: string;
  redirectUri: string;
  gdprAccepted: boolean;
  deviceInfo?: string;
}

export class AuthApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'AuthApiError';
    this.status = status;
    this.detail = detail;
  }
}

function apiUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStoredTokens(): StoredTokens | null {
  const storage = getStorage();
  if (storage === null) {
    return null;
  }
  try {
    const accessToken = storage.getItem(ACCESS_TOKEN_STORAGE_KEY);
    const refreshToken = storage.getItem(REFRESH_TOKEN_STORAGE_KEY);
    return accessToken !== null && refreshToken !== null && accessToken !== '' && refreshToken !== ''
      ? {accessToken, refreshToken}
      : null;
  } catch {
    return null;
  }
}

export function notifyAuthStateChanged(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  window.dispatchEvent(new Event(AUTH_STATE_EVENT));
}

export function storeTokens(pair: TokenPair): void {
  const storage = getStorage();
  if (storage !== null) {
    try {
      storage.setItem(ACCESS_TOKEN_STORAGE_KEY, pair.access_token);
      storage.setItem(REFRESH_TOKEN_STORAGE_KEY, pair.refresh_token);
    } catch {
      // Blocked storage (private mode) keeps the session in memory for this tab only.
    }
  }
  notifyAuthStateChanged();
}

export function clearStoredTokens(): void {
  const storage = getStorage();
  if (storage !== null) {
    try {
      storage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
      storage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    } catch {
      // Nothing to clean up when storage is unavailable.
    }
  }
  notifyAuthStateChanged();
}

export function subscribeToAuthState(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => undefined;
  }
  window.addEventListener(AUTH_STATE_EVENT, listener);
  return () => window.removeEventListener(AUTH_STATE_EVENT, listener);
}

export function canManageShop(user: AuthUser | null): boolean {
  return user !== null && (user.role === 'master' || user.role === 'superadmin');
}

export function getDeviceInfo(): string | undefined {
  if (typeof navigator === 'undefined') {
    return undefined;
  }
  const info = navigator.userAgent.trim();
  return info === '' ? undefined : info.slice(0, 255);
}

const USER_ROLES: readonly string[] = ['superadmin', 'master', 'buyer'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTokenPair(value: unknown): value is TokenPair {
  return (
    isRecord(value) &&
    typeof value.access_token === 'string' &&
    value.access_token !== '' &&
    typeof value.refresh_token === 'string' &&
    value.refresh_token !== ''
  );
}

function isAuthUser(value: unknown): value is AuthUser {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.email === 'string' &&
    typeof value.role === 'string' &&
    USER_ROLES.includes(value.role) &&
    typeof value.is_active === 'boolean' &&
    typeof value.marketing_opt_in === 'boolean' &&
    typeof value.created_at === 'string'
  );
}

function isLocalizedText(value: unknown): value is LocalizedText {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isShopProfile(value: unknown): value is ShopProfile {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.slug === 'string' &&
    typeof value.name === 'string' &&
    isLocalizedText(value.bio) &&
    isLocalizedText(value.return_policy) &&
    isNullableString(value.legal_name) &&
    isNullableString(value.legal_address) &&
    isNullableString(value.vat_id) &&
    typeof value.is_verified === 'boolean' &&
    typeof value.created_at === 'string' &&
    typeof value.updated_at === 'string'
  );
}

export async function toAuthApiError(response: Response): Promise<AuthApiError> {
  let detail = '';
  try {
    const payload: unknown = await response.json();
    if (isRecord(payload) && typeof payload.detail === 'string') {
      detail = payload.detail;
    }
  } catch {
    // Non-JSON error bodies (proxy errors) are reported by status alone.
  }
  return new AuthApiError(response.status, detail);
}

interface JsonRequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  accessToken?: string | null;
}

function sendJson(path: string, options: JsonRequestOptions): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.accessToken !== undefined && options.accessToken !== null) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  return fetch(apiUrl(path), {
    method: options.method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: 'no-store'
  });
}

async function readTokenPair(response: Response): Promise<TokenPair> {
  if (!response.ok) {
    throw await toAuthApiError(response);
  }
  const payload: unknown = await response.json();
  if (!isTokenPair(payload)) {
    throw new AuthApiError(response.status, 'Unexpected token response payload');
  }
  return {access_token: payload.access_token, refresh_token: payload.refresh_token};
}

export async function registerAccount(input: RegisterInput): Promise<TokenPair> {
  const response = await sendJson('/api/auth/register', {
    method: 'POST',
    body: {
      email: input.email,
      password: input.password,
      gdpr_accepted: input.gdprAccepted,
      marketing_opt_in: input.marketingOptIn
    }
  });
  const pair = await readTokenPair(response);
  storeTokens(pair);
  return pair;
}

export async function loginWithPassword(input: LoginInput): Promise<TokenPair> {
  const response = await sendJson('/api/auth/login', {
    method: 'POST',
    body: {
      email: input.email,
      password: input.password,
      device_info: input.deviceInfo ?? getDeviceInfo() ?? null
    }
  });
  const pair = await readTokenPair(response);
  storeTokens(pair);
  return pair;
}

export async function loginWithOAuth(
  provider: OAuthProvider,
  input: OAuthCallbackInput
): Promise<TokenPair> {
  const response = await sendJson(`/api/auth/oauth/${provider}`, {
    method: 'POST',
    body: {
      code: input.code,
      redirect_uri: input.redirectUri,
      gdpr_accepted: input.gdprAccepted,
      device_info: input.deviceInfo ?? getDeviceInfo() ?? null
    }
  });
  const pair = await readTokenPair(response);
  storeTokens(pair);
  return pair;
}

export async function refreshTokenPair(refreshToken: string): Promise<TokenPair> {
  const response = await sendJson('/api/auth/refresh', {
    method: 'POST',
    body: {refresh_token: refreshToken, device_info: getDeviceInfo() ?? null}
  });
  const pair = await readTokenPair(response);
  storeTokens(pair);
  return pair;
}

export async function logoutSession(): Promise<void> {
  const tokens = readStoredTokens();
  try {
    if (tokens !== null) {
      await sendJson('/api/auth/logout', {
        method: 'POST',
        body: {refresh_token: tokens.refreshToken}
      });
    }
  } catch {
    // Local sign-out must still succeed when the API is unreachable.
  }
  clearStoredTokens();
}

let pendingRefresh: Promise<TokenPair | null> | null = null;

function rotateTokens(refreshToken: string): Promise<TokenPair | null> {
  // Concurrent 401s share one refresh call so a single-use refresh token is spent once.
  if (pendingRefresh === null) {
    pendingRefresh = refreshTokenPair(refreshToken)
      .then(
        (pair): TokenPair | null => pair,
        () => null
      )
      .finally(() => {
        pendingRefresh = null;
      });
  }
  return pendingRefresh;
}

async function sendAuthorized(
  path: string,
  init: RequestInit,
  accessToken: string | null
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (accessToken !== null) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  return fetch(apiUrl(path), {...init, headers, cache: 'no-store'});
}

export async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const tokens = readStoredTokens();
  const response = await sendAuthorized(path, init, tokens === null ? null : tokens.accessToken);
  if (response.status !== 401 || tokens === null) {
    return response;
  }

  const refreshed = await rotateTokens(tokens.refreshToken);
  if (refreshed === null) {
    clearStoredTokens();
    return response;
  }
  return sendAuthorized(path, init, refreshed.access_token);
}


export async function fetchCurrentUser(): Promise<AuthUser> {
  const response = await authorizedFetch('/api/auth/me');
  if (!response.ok) {
    throw await toAuthApiError(response);
  }
  const payload: unknown = await response.json();
  if (!isAuthUser(payload)) {
    throw new AuthApiError(response.status, 'Unexpected user payload');
  }
  return payload;
}

export async function fetchMyShop(): Promise<ShopProfile | null> {
  const response = await authorizedFetch('/api/shops/me');
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw await toAuthApiError(response);
  }
  const payload: unknown = await response.json();
  if (!isShopProfile(payload)) {
    throw new AuthApiError(response.status, 'Unexpected shop payload');
  }
  return payload;
}

export async function saveMyShop(input: ShopUpsertInput): Promise<ShopProfile> {
  const response = await authorizedFetch('/api/shops/me', {
    method: 'PUT',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input)
  });
  if (!response.ok) {
    throw await toAuthApiError(response);
  }
  const payload: unknown = await response.json();
  if (!isShopProfile(payload)) {
    throw new AuthApiError(response.status, 'Unexpected shop payload');
  }
  return payload;
}

export interface OAuthProviderSettings {
  authorizeUrl: string;
  clientId: string;
  scope: string;
}

export function getOAuthProviderSettings(provider: OAuthProvider): OAuthProviderSettings | null {
  const rawClientId =
    provider === 'google'
      ? process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID
      : process.env.NEXT_PUBLIC_META_CLIENT_ID;
  const clientId = rawClientId?.trim();
  if (!clientId) {
    return null;
  }
  return provider === 'google'
    ? {authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth', clientId, scope: 'openid email'}
    : {authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth', clientId, scope: 'email'};
}

export function buildOAuthAuthorizeUrl(provider: OAuthProvider, redirectUri: string): string | null {
  const settings = getOAuthProviderSettings(provider);
  if (settings === null) {
    return null;
  }
  const params = new URLSearchParams({
    client_id: settings.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: settings.scope,
    state: provider
  });
  return `${settings.authorizeUrl}?${params.toString()}`;
}

