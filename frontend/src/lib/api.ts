export const DEFAULT_API_URL = 'http://localhost:8000';

export interface HealthResponse {
  status: string;
}

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!configured) {
    return DEFAULT_API_URL;
  }
  return configured.replace(/\/+$/, '');
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch(`${getApiBaseUrl()}/api/health`, {signal, cache: 'no-store'});
  if (!response.ok) {
    throw new Error(`Health check failed with status ${response.status}`);
  }

  const payload: unknown = await response.json();
  if (!isHealthResponse(payload)) {
    throw new Error('Unexpected health response payload');
  }
  return payload;
}

function isHealthResponse(value: unknown): value is HealthResponse {
  return (
    typeof value === 'object' && value !== null && typeof (value as {status?: unknown}).status === 'string'
  );
}
