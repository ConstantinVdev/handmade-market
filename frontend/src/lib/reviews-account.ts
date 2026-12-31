import {authorizedFetch, clearStoredTokens} from '@/lib/auth';

export const REVIEWABLE_SUB_ORDER_STATUSES: readonly string[] = ['delivered', 'completed'];
export const INVOICE_UNAVAILABLE_STATUSES: readonly string[] = [
  'pending_payment',
  'cancelled',
  'expired'
];
export const MIN_REVIEW_RATING = 1;
export const MAX_REVIEW_RATING = 5;
export const MAX_REVIEW_COMMENT_LENGTH = 2000;
export const GDPR_ANONYMIZE_CONFIRM_WORD = 'DELETE';

export interface ProductReview {
  id: number;
  sub_order_id: number;
  product_id: number;
  rating: number;
  comment: string;
  author_label: string;
  created_at: string;
}

export interface ProductReviews {
  product_slug: string;
  reviews: ProductReview[];
  average_rating: number | null;
  reviews_count: number;
}

export interface ReviewInput {
  productId: number;
  rating: number;
  comment?: string;
}

export interface ActiveSession {
  id: number;
  device_info: string | null;
  created_at: string;
  expires_at: string;
}

export class ReviewsAccountApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'ReviewsAccountApiError';
    this.status = status;
    this.detail = detail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

function ratingNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function parseProductReview(value: unknown): ProductReview | null {
  if (!isRecord(value) || !isCount(value.id)) {
    return null;
  }
  if (
    !isCount(value.sub_order_id) || !isCount(value.product_id) || !isCount(value.rating) ||
    !isString(value.comment) || !isString(value.author_label) || !isString(value.created_at)
  ) {
    return null;
  }
  return {
    id: value.id,
    sub_order_id: value.sub_order_id,
    product_id: value.product_id,
    rating: value.rating,
    comment: value.comment,
    author_label: value.author_label,
    created_at: value.created_at
  };
}

function parseProductReviews(response: Response, payload: unknown): ProductReviews {
  const rawReviews = isRecord(payload) ? payload.reviews : null;
  if (
    !isRecord(payload) || !isString(payload.product_slug) || !Array.isArray(rawReviews) ||
    !isCount(payload.reviews_count)
  ) {
    throw new ReviewsAccountApiError(response.status, 'Unexpected product reviews payload');
  }
  const reviews = rawReviews.map(parseProductReview);
  if (reviews.some((review) => review === null)) {
    throw new ReviewsAccountApiError(response.status, 'Unexpected product review payload');
  }
  return {
    product_slug: payload.product_slug,
    reviews: reviews.filter((review): review is ProductReview => review !== null),
    average_rating: ratingNumber(payload.average_rating),
    reviews_count: payload.reviews_count
  };
}

function parseActiveSession(value: unknown): ActiveSession | null {
  if (!isRecord(value) || !isCount(value.id)) {
    return null;
  }
  if (
    !isNullableString(value.device_info) || !isString(value.created_at) ||
    !isString(value.expires_at)
  ) {
    return null;
  }
  return {
    id: value.id,
    device_info: value.device_info,
    created_at: value.created_at,
    expires_at: value.expires_at
  };
}

function parseFilename(header: string | null, fallback: string): string {
  if (header === null) {
    return fallback;
  }
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match === null || match[1].trim() === '' ? fallback : match[1].trim();
}

function saveBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function readError(response: Response): Promise<ReviewsAccountApiError> {
  let detail = '';
  try {
    const payload: unknown = await response.json();
    if (isRecord(payload) && typeof payload.detail === 'string') {
      detail = payload.detail;
    }
  } catch {
    // Non-JSON error bodies (proxy errors) are reported by status alone.
  }
  return new ReviewsAccountApiError(response.status, detail);
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw await readError(response);
  }
  return (await response.json()) as unknown;
}

async function expectNoContent(response: Response): Promise<void> {
  if (!response.ok) {
    throw await readError(response);
  }
}

async function downloadFile(path: string, fallbackFilename: string): Promise<string> {
  const response = await authorizedFetch(path);
  if (!response.ok) {
    throw await readError(response);
  }
  const filename = parseFilename(response.headers.get('Content-Disposition'), fallbackFilename);
  saveBlob(await response.blob(), filename);
  return filename;
}

export function canReviewSubOrder(status: string): boolean {
  return REVIEWABLE_SUB_ORDER_STATUSES.includes(status);
}

export function canDownloadInvoice(orderStatus: string, paidAt: string | null): boolean {
  return paidAt !== null && !INVOICE_UNAVAILABLE_STATUSES.includes(orderStatus);
}

export async function createVerifiedReview(
  subOrderId: number,
  input: ReviewInput
): Promise<ProductReview> {
  const response = await authorizedFetch(`/api/orders/sub-orders/${subOrderId}/reviews`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      product_id: input.productId,
      rating: input.rating,
      comment: input.comment ?? ''
    })
  });
  const review = parseProductReview(await readJson(response));
  if (review === null) {
    throw new ReviewsAccountApiError(response.status, 'Unexpected review payload');
  }
  return review;
}

export async function fetchProductReviews(slug: string): Promise<ProductReviews> {
  const response = await authorizedFetch(`/api/products/${encodeURIComponent(slug)}/reviews`);
  return parseProductReviews(response, await readJson(response));
}

export async function downloadOrderInvoicePdf(orderId: number): Promise<string> {
  return downloadFile(`/api/orders/${orderId}/invoice.pdf`, `INV-${orderId}.pdf`);
}

export async function requestPasswordReset(email: string): Promise<void> {
  const response = await authorizedFetch('/api/auth/password-reset/request', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email})
  });
  await expectNoContent(response);
}

export async function confirmPasswordReset(token: string, newPassword: string): Promise<void> {
  const response = await authorizedFetch('/api/auth/password-reset/confirm', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({token, new_password: newPassword})
  });
  await expectNoContent(response);
}

export async function fetchActiveSessions(): Promise<ActiveSession[]> {
  const response = await authorizedFetch('/api/auth/sessions');
  const payload = await readJson(response);
  if (!Array.isArray(payload)) {
    throw new ReviewsAccountApiError(response.status, 'Unexpected sessions payload');
  }
  const sessions = payload.map(parseActiveSession);
  if (sessions.some((session) => session === null)) {
    throw new ReviewsAccountApiError(response.status, 'Unexpected session payload');
  }
  return sessions.filter((session): session is ActiveSession => session !== null);
}

export async function revokeSessionById(sessionId: number): Promise<void> {
  const response = await authorizedFetch(`/api/auth/sessions/${sessionId}`, {method: 'DELETE'});
  await expectNoContent(response);
}

export async function revokeAllSessions(): Promise<void> {
  const response = await authorizedFetch('/api/auth/sessions/revoke-all', {method: 'POST'});
  await expectNoContent(response);
  // revoke-all also burns the refresh token of this tab, so the local session is gone.
  clearStoredTokens();
}

export async function downloadGdprExportJson(): Promise<string> {
  return downloadFile('/api/auth/me/export', 'gdpr-export.json');
}

export async function anonymizeMyAccount(): Promise<void> {
  const response = await authorizedFetch('/api/auth/me/anonymize', {method: 'POST'});
  await expectNoContent(response);
  clearStoredTokens();
}
