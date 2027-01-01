import {getApiBaseUrl} from '@/lib/api';
import {authorizedFetch, type LocalizedText} from '@/lib/auth';
import {formatMoneyAmount} from '@/lib/currency';

export interface ProductImage {id: number; thumb_url: string; full_url: string; position: number;}

export interface ProductVariant {
  id: number; product_id: number; sku: string | null; title: LocalizedText;
  attributes: Record<string, string>; price: string;
  effective_price?: string | null; original_price?: string | null;
  discount_percent?: number | null;
  stock: number; is_default: boolean; position: number;
}

export interface Product {
  id: number; slug: string; title: LocalizedText; description: LocalizedText;
  price: string; effective_price?: string | null; original_price?: string | null;
  discount_percent?: number | null; vat_rate: string; stock: number;
  is_unique: boolean; is_published: boolean; views_count: number; likes_count: number;
  category_id: number | null; shop_slug: string; shop_name: string;
  images: ProductImage[]; variants: ProductVariant[];
  created_at: string; updated_at: string;
}

export interface Category {id: number; slug: string; name: LocalizedText;}

export interface ProductList {items: Product[]; total: number; limit: number; offset: number;}

export interface ProductFilters {
  search?: string; categorySlug?: string; shopSlug?: string;
  inStockOnly?: boolean; onSaleOnly?: boolean; limit?: number; offset?: number;
}

export interface WishlistPayload {items: Product[]; product_ids: number[];}

export interface LikeResult {liked: boolean; likes_count: number;}

export interface MasterProductInput {
  slug: string; title: LocalizedText; description: LocalizedText; category_id: number | null;
  price: string; vat_rate: string; stock: number; is_unique: boolean; is_published: boolean;
}

export const MAX_BATCH_IDS = 20;

export class ProductApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'ProductApiError';
    this.status = status;
    this.detail = detail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
// Sale fields are optional and Decimals arrive as strings ("20.00").
const isSaleField = (value: unknown): boolean =>
  value === undefined || value === null || isString(value) || isNumber(value);

function toDiscountPercent(value: unknown): number | null {
  const amount = value === null || value === undefined ? Number.NaN : Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function normalizeVariant(variant: ProductVariant): ProductVariant {
  return {...variant, discount_percent: toDiscountPercent(variant.discount_percent)};
}

function normalizeProduct(product: Product): Product {
  const variants = product.variants.map(normalizeVariant);
  return {...product, discount_percent: toDiscountPercent(product.discount_percent), variants};
}

function isLocalizedText(value: unknown): value is LocalizedText {
  return isRecord(value) && Object.values(value).every(isString);
}

function isProductImage(value: unknown): value is ProductImage {
  return (
    isRecord(value) &&
    isNumber(value.id) && isString(value.thumb_url) &&
    isString(value.full_url) && isNumber(value.position)
  );
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every(isString);
}

export function isProductVariant(value: unknown): value is ProductVariant {
  return (
    isRecord(value) && isNumber(value.id) && isNumber(value.product_id) &&
    (value.sku === null || isString(value.sku)) && isLocalizedText(value.title) &&
    isStringRecord(value.attributes) && isString(value.price) && isNumber(value.stock) &&
    isSaleField(value.effective_price) && isSaleField(value.original_price) &&
    isSaleField(value.discount_percent) && isBoolean(value.is_default) && isNumber(value.position)
  );
}

function isProduct(value: unknown): value is Product {
  return (
    isRecord(value) && isNumber(value.id) && isString(value.slug) &&
    isLocalizedText(value.title) && isLocalizedText(value.description) &&
    isString(value.price) && isString(value.vat_rate) && isNumber(value.stock) &&
    isSaleField(value.effective_price) && isSaleField(value.original_price) &&
    isSaleField(value.discount_percent) &&
    isBoolean(value.is_unique) && isBoolean(value.is_published) && isNumber(value.views_count) &&
    isNumber(value.likes_count) && (value.category_id === null || isNumber(value.category_id)) &&
    isString(value.shop_slug) && isString(value.shop_name) &&
    Array.isArray(value.images) && value.images.every(isProductImage) &&
    Array.isArray(value.variants) && value.variants.every(isProductVariant) &&
    isString(value.created_at) && isString(value.updated_at)
  );
}

function isProductArray(value: unknown): value is Product[] {
  return Array.isArray(value) && value.every((item) => isProduct(item));
}

function isCategory(value: unknown): value is Category {
  return isRecord(value) && isNumber(value.id) && isString(value.slug) && isLocalizedText(value.name);
}

function isCategoryArray(value: unknown): value is Category[] {
  return Array.isArray(value) && value.every((item) => isCategory(item));
}

function isProductList(value: unknown): value is ProductList {
  return (
    isRecord(value) &&
    isProductArray(value.items) &&
    isNumber(value.total) && isNumber(value.limit) && isNumber(value.offset)
  );
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => isNumber(item));
}

function isWishlistPayload(value: unknown): value is WishlistPayload {
  return isRecord(value) && isProductArray(value.items) && isNumberArray(value.product_ids);
}

function isLikeResult(value: unknown): value is LikeResult {
  return isRecord(value) && isBoolean(value.liked) && isNumber(value.likes_count);
}

function isViewsPayload(value: unknown): value is {views_count: number} {
  return isRecord(value) && isNumber(value.views_count);
}

export function pickLocalized(record: LocalizedText | null | undefined, locale: string): string {
  if (record === null || record === undefined) {
    return '';
  }
  const normalized = locale.trim().toLowerCase();
  const base = normalized.split(/[-_]/)[0] ?? 'en';
  // Requested locale first, then the en/de pair, then whatever text exists at all.
  for (const candidate of [normalized, base, 'en', 'de']) {
    const value = record[candidate];
    if (value !== undefined && value.trim() !== '') {
      return value.trim();
    }
  }
  for (const value of Object.values(record)) {
    if (value.trim() !== '') {
      return value.trim();
    }
  }
  return '';
}

export function resolveMediaUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) {
    return url;
  }
  const base = getApiBaseUrl();
  return url.startsWith('/') ? `${base}${url}` : `${base}/${url}`;
}

export function formatPrice(price: string, locale: string): string {
  const amount = Number(price);
  if (!Number.isFinite(amount)) {
    return price;
  }
  return formatMoneyAmount(amount, 'EUR', locale);
}

function apiUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}

export async function toProductApiError(response: Response): Promise<ProductApiError> {
  let detail = '';
  try {
    const payload: unknown = await response.json();
    if (isRecord(payload) && typeof payload.detail === 'string') {
      detail = payload.detail;
    }
  } catch {
    // Non-JSON error bodies (proxy errors) are reported by status alone.
  }
  return new ProductApiError(response.status, detail);
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw await toProductApiError(response);
  }
  const payload: unknown = await response.json();
  return payload;
}

function jsonRequest(method: 'POST' | 'PUT', body: unknown): RequestInit {
  return {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)};
}

async function readProduct(response: Response): Promise<Product> {
  const payload = await readJson(response);
  if (!isProduct(payload)) {
    throw new ProductApiError(response.status, 'Unexpected product payload');
  }
  return normalizeProduct(payload);
}

async function readProductList(response: Response): Promise<Product[]> {
  const payload = await readJson(response);
  if (!isProductArray(payload)) {
    throw new ProductApiError(response.status, 'Unexpected product payload');
  }
  return payload.map(normalizeProduct);
}

function buildProductQuery(filters: ProductFilters): string {
  const params = new URLSearchParams();
  if (filters.search !== undefined && filters.search.trim() !== '') {
    params.set('search', filters.search.trim());
  }
  if (filters.categorySlug !== undefined && filters.categorySlug !== '') {
    params.set('category_slug', filters.categorySlug);
  }
  if (filters.shopSlug !== undefined && filters.shopSlug !== '') {
    params.set('shop_slug', filters.shopSlug);
  }
  if (filters.inStockOnly === true) {
    params.set('in_stock_only', 'true');
  }
  if (filters.onSaleOnly === true) {
    params.set('on_sale_only', 'true');
  }
  if (filters.limit !== undefined) {
    params.set('limit', String(filters.limit));
  }
  if (filters.offset !== undefined) {
    params.set('offset', String(filters.offset));
  }
  return params.toString();
}

export async function fetchCategories(signal?: AbortSignal): Promise<Category[]> {
  const response = await fetch(apiUrl('/api/categories'), {signal, cache: 'no-store'});
  const payload = await readJson(response);
  if (!isCategoryArray(payload)) {
    throw new ProductApiError(response.status, 'Unexpected categories payload');
  }
  return payload;
}

export async function fetchProducts(
  filters: ProductFilters = {}, signal?: AbortSignal
): Promise<ProductList> {
  const query = buildProductQuery(filters);
  const response = await fetch(
    apiUrl(`/api/products${query === '' ? '' : `?${query}`}`),
    {signal, cache: 'no-store'}
  );
  const payload = await readJson(response);
  if (!isProductList(payload)) {
    throw new ProductApiError(response.status, 'Unexpected product list payload');
  }
  return {...payload, items: payload.items.map(normalizeProduct)};
}

// A missing or unpublished product resolves to null so pages can call notFound().
export async function fetchProductBySlug(
  slug: string, signal?: AbortSignal
): Promise<Product | null> {
  const response = await fetch(apiUrl(`/api/products/${encodeURIComponent(slug)}`), {
    signal,
    cache: 'no-store'
  });
  if (response.status === 404) {
    return null;
  }
  return readProduct(response);
}

export function normalizeProductIds(ids: readonly number[]): number[] {
  const unique = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
  return unique.slice(0, MAX_BATCH_IDS);
}

export async function fetchProductsByIds(
  ids: readonly number[],
  signal?: AbortSignal
): Promise<Product[]> {
  const normalized = normalizeProductIds(ids);
  if (normalized.length === 0) {
    return [];
  }
  const response = await fetch(
    apiUrl(`/api/products/by-ids?ids=${normalized.join(',')}`),
    {signal, cache: 'no-store'}
  );
  return readProductList(response);
}

export async function recordProductView(slug: string): Promise<number> {
  const response = await fetch(apiUrl(`/api/products/${encodeURIComponent(slug)}/view`), {
    method: 'POST',
    cache: 'no-store'
  });
  const payload = await readJson(response);
  if (!isViewsPayload(payload)) {
    throw new ProductApiError(response.status, 'Unexpected product view payload');
  }
  return payload.views_count;
}

export async function toggleProductLike(productId: number): Promise<LikeResult> {
  const response = await authorizedFetch(
    `/api/products/${encodeURIComponent(String(productId))}/like`,
    {method: 'POST'}
  );
  const payload = await readJson(response);
  if (!isLikeResult(payload)) {
    throw new ProductApiError(response.status, 'Unexpected like payload');
  }
  return payload;
}

export async function fetchWishlist(): Promise<WishlistPayload> {
  const response = await authorizedFetch('/api/wishlist');
  const payload = await readJson(response);
  if (!isWishlistPayload(payload)) {
    throw new ProductApiError(response.status, 'Unexpected wishlist payload');
  }
  return {...payload, items: payload.items.map(normalizeProduct)};
}

export async function mergeGuestWishlist(productIds: readonly number[]): Promise<number[]> {
  const response = await authorizedFetch(
    '/api/wishlist/merge',
    jsonRequest('POST', {product_ids: productIds})
  );
  const payload = await readJson(response);
  if (!isRecord(payload) || !isNumberArray(payload.product_ids)) {
    throw new ProductApiError(response.status, 'Unexpected wishlist merge payload');
  }
  return payload.product_ids;
}

export async function fetchMasterProducts(): Promise<Product[]> {
  return readProductList(await authorizedFetch('/api/master/products'));
}

export async function createMasterProduct(input: MasterProductInput): Promise<Product> {
  return readProduct(await authorizedFetch('/api/master/products', jsonRequest('POST', input)));
}

export async function updateMasterProduct(
  productId: number, input: MasterProductInput
): Promise<Product> {
  return readProduct(
    await authorizedFetch(`/api/master/products/${productId}`, jsonRequest('PUT', input))
  );
}

export async function deleteMasterProduct(productId: number): Promise<void> {
  const response = await authorizedFetch(`/api/master/products/${productId}`, {method: 'DELETE'});
  if (!response.ok) {
    throw await toProductApiError(response);
  }
}

export async function uploadProductImage(productId: number, file: File): Promise<ProductImage> {
  const form = new FormData();
  form.append('file', file);
  // No Content-Type header here: the browser must set the multipart boundary itself.
  const response = await authorizedFetch(`/api/master/products/${productId}/images`, {
    method: 'POST',
    body: form
  });
  const payload = await readJson(response);
  if (!isProductImage(payload)) {
    throw new ProductApiError(response.status, 'Unexpected product image payload');
  }
  return payload;
}

export async function deleteProductImage(productId: number, imageId: number): Promise<void> {
  const response = await authorizedFetch(
    `/api/master/products/${productId}/images/${imageId}`,
    {method: 'DELETE'}
  );
  if (!response.ok) {
    throw await toProductApiError(response);
  }
}

