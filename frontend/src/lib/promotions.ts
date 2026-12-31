import {authorizedFetch} from '@/lib/auth';

export type DiscountType = 'percent' | 'fixed';

const DISCOUNT_TYPES: readonly DiscountType[] = ['percent', 'fixed'];

export interface PromotionPreviewItem {
  variant_id: number;
  quantity: number;
}

export interface PromotionPreviewInput {
  items: readonly PromotionPreviewItem[];
  couponCode?: string;
  giftCardCode?: string;
}

export interface PromotionPreview {
  raw_total: string;
  discount_amount: string;
  gift_card_amount: string;
  final_total: string;
  coupon_code: string | null;
  gift_card_code: string | null;
}

export interface Coupon {
  id: number; code: string; shop_id: number | null; discount_type: DiscountType;
  discount_value: string; min_order_amount: string; max_uses: number | null;
  used_count: number; expires_at: string | null; is_active: boolean; created_at: string;
}

export interface CouponCreateInput {
  code: string; discountType: DiscountType; discountValue: string;
  minOrderAmount?: string; maxUses?: number | null; expiresAt?: string | null;
}

export interface GiftCard {
  id: number; code: string; initial_balance: string; current_balance: string;
  currency: string; recipient_email: string | null; expires_at: string | null;
  is_active: boolean; created_at: string;
}

export interface GiftCardCreateInput {
  code: string; initialBalance: string;
  recipientEmail?: string | null; expiresAt?: string | null;
}

export class PromotionApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'PromotionApiError';
    this.status = status;
    this.detail = detail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';
const isNullableCount = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0);

function moneyString(value: unknown): string | null {
  if (isString(value) && value.trim() !== '' && Number.isFinite(Number(value))) {
    return value;
  }
  if (isNumber(value)) {
    return value.toFixed(2);
  }
  return null;
}

function optionalString(value: unknown): string | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  return isString(value) ? value : undefined;
}

function normalizeDiscountType(value: unknown): DiscountType | null {
  return DISCOUNT_TYPES.find((candidate) => candidate === value) ?? null;
}

export function parsePromotionPreview(value: unknown): PromotionPreview | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawTotal = moneyString(value.raw_total);
  const discount = moneyString(value.discount_amount);
  const giftCard = moneyString(value.gift_card_amount);
  const finalTotal = moneyString(value.final_total);
  const couponCode = optionalString(value.coupon_code);
  const giftCardCode = optionalString(value.gift_card_code);
  if (
    rawTotal === null || discount === null || giftCard === null || finalTotal === null ||
    couponCode === undefined || giftCardCode === undefined
  ) {
    return null;
  }
  return {
    raw_total: rawTotal, discount_amount: discount, gift_card_amount: giftCard,
    final_total: finalTotal, coupon_code: couponCode, gift_card_code: giftCardCode
  };
}

export function parseCoupon(value: unknown): Coupon | null {
  if (!isRecord(value) || !isNumber(value.id)) {
    return null;
  }
  const discountType = normalizeDiscountType(value.discount_type);
  const discountValue = moneyString(value.discount_value);
  const minOrder = moneyString(value.min_order_amount);
  if (
    !isString(value.code) || !isNullableCount(value.shop_id) || discountType === null ||
    discountValue === null || minOrder === null || !isNullableCount(value.max_uses) ||
    !isCount(value.used_count) || !isNullableString(value.expires_at) ||
    typeof value.is_active !== 'boolean' || !isString(value.created_at)
  ) {
    return null;
  }
  return {
    id: value.id, code: value.code, shop_id: value.shop_id, discount_type: discountType,
    discount_value: discountValue, min_order_amount: minOrder, max_uses: value.max_uses,
    used_count: value.used_count, expires_at: value.expires_at, is_active: value.is_active,
    created_at: value.created_at
  };
}

export function parseGiftCard(value: unknown): GiftCard | null {
  if (!isRecord(value) || !isNumber(value.id)) {
    return null;
  }
  const initial = moneyString(value.initial_balance);
  const current = moneyString(value.current_balance);
  if (
    !isString(value.code) || initial === null || current === null ||
    !isString(value.currency) || !isNullableString(value.recipient_email) ||
    !isNullableString(value.expires_at) || typeof value.is_active !== 'boolean' ||
    !isString(value.created_at)
  ) {
    return null;
  }
  return {
    id: value.id, code: value.code, initial_balance: initial, current_balance: current,
    currency: value.currency, recipient_email: value.recipient_email,
    expires_at: value.expires_at, is_active: value.is_active, created_at: value.created_at
  };
}

export function normalizePromotionCode(value: string): string {
  return value.trim().toUpperCase();
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    let detail = '';
    try {
      const payload: unknown = await response.json();
      if (isRecord(payload) && typeof payload.detail === 'string') {
        detail = payload.detail;
      }
    } catch {
      // Non-JSON error bodies (proxy errors) are reported by status alone.
    }
    throw new PromotionApiError(response.status, detail);
  }
  return (await response.json()) as unknown;
}

function expectSingle<T>(
  response: Response, payload: unknown, parse: (raw: unknown) => T | null, message: string
): T {
  const parsed = parse(payload);
  if (parsed === null) {
    throw new PromotionApiError(response.status, message);
  }
  return parsed;
}

function expectList<T>(
  response: Response, payload: unknown, parse: (raw: unknown) => T | null,
  listMessage: string, itemMessage: string
): T[] {
  if (!Array.isArray(payload)) {
    throw new PromotionApiError(response.status, listMessage);
  }
  const items = payload.map(parse);
  if (items.some((item) => item === null)) {
    throw new PromotionApiError(response.status, itemMessage);
  }
  return items.filter((item): item is T => item !== null);
}

function postJson(body: Record<string, unknown>): RequestInit {
  return {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  };
}

function codeField(value: string | undefined): string | null {
  const normalized = value === undefined ? '' : normalizePromotionCode(value);
  return normalized === '' ? null : normalized;
}

function couponBody(input: CouponCreateInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    code: normalizePromotionCode(input.code),
    discount_type: input.discountType,
    discount_value: input.discountValue,
    min_order_amount: input.minOrderAmount ?? '0.00'
  };
  if (input.maxUses !== undefined && input.maxUses !== null) {
    body.max_uses = input.maxUses;
  }
  if (input.expiresAt !== undefined && input.expiresAt !== null) {
    body.expires_at = input.expiresAt;
  }
  return body;
}

export interface CouponFormDraft {
  code: string;
  discountType: DiscountType;
  discountValue: string;
  minOrderAmount: string;
  maxUses: string;
  expiresAt: string;
}

function draftAmount(value: string): string | null {
  if (value.trim() === '') {
    return null;
  }
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : null;
}

function draftIsoDate(value: string): string | null {
  if (value.trim() === '') {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

// Drafts are raw <input> strings: blank optional fields become API defaults (never '' or NaN).
export function buildCouponCreateInput(draft: CouponFormDraft): CouponCreateInput | null {
  const code = normalizePromotionCode(draft.code);
  const discountValue = draftAmount(draft.discountValue);
  const minOrderAmount =
    draft.minOrderAmount.trim() === '' ? '0.00' : draftAmount(draft.minOrderAmount);
  const maxUses = draft.maxUses.trim() === '' ? null : Number(draft.maxUses);
  if (
    code.length < 3 || discountValue === null || Number(discountValue) <= 0 ||
    minOrderAmount === null || (draft.discountType === 'percent' && Number(discountValue) > 100) ||
    (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1))
  ) {
    return null;
  }
  return {
    code, discountType: draft.discountType, discountValue, minOrderAmount, maxUses,
    expiresAt: draftIsoDate(draft.expiresAt)
  };
}

export async function previewPromotions(input: PromotionPreviewInput): Promise<PromotionPreview> {
  const body: Record<string, unknown> = {
    items: input.items.map((item) => ({variant_id: item.variant_id, quantity: item.quantity}))
  };
  const couponCode = codeField(input.couponCode);
  const giftCardCode = codeField(input.giftCardCode);
  if (couponCode !== null) {
    body.coupon_code = couponCode;
  }
  if (giftCardCode !== null) {
    body.gift_card_code = giftCardCode;
  }
  const response = await authorizedFetch('/api/promotions/preview', postJson(body));
  return expectSingle(
    response, await readJson(response), parsePromotionPreview, 'Unexpected promotion preview payload'
  );
}

export async function fetchMasterCoupons(): Promise<Coupon[]> {
  const response = await authorizedFetch('/api/master/coupons');
  return expectList(
    response, await readJson(response), parseCoupon, 'Unexpected coupon list payload',
    'Unexpected coupon payload'
  );
}

export async function createMasterCoupon(input: CouponCreateInput): Promise<Coupon> {
  const response = await authorizedFetch('/api/master/coupons', postJson(couponBody(input)));
  return expectSingle(response, await readJson(response), parseCoupon, 'Unexpected coupon payload');
}

export async function fetchAdminCoupons(): Promise<Coupon[]> {
  const response = await authorizedFetch('/api/admin/coupons');
  return expectList(
    response, await readJson(response), parseCoupon, 'Unexpected coupon list payload',
    'Unexpected coupon payload'
  );
}

export async function createAdminCoupon(input: CouponCreateInput): Promise<Coupon> {
  const response = await authorizedFetch('/api/admin/coupons', postJson(couponBody(input)));
  return expectSingle(response, await readJson(response), parseCoupon, 'Unexpected coupon payload');
}

export async function fetchAdminGiftCards(): Promise<GiftCard[]> {
  const response = await authorizedFetch('/api/admin/gift-cards');
  return expectList(
    response, await readJson(response), parseGiftCard, 'Unexpected gift card list payload',
    'Unexpected gift card payload'
  );
}

export async function createAdminGiftCard(input: GiftCardCreateInput): Promise<GiftCard> {
  const body: Record<string, unknown> = {
    code: normalizePromotionCode(input.code),
    initial_balance: input.initialBalance
  };
  const recipient = input.recipientEmail?.trim() ?? '';
  if (recipient !== '') {
    body.recipient_email = recipient;
  }
  if (input.expiresAt !== undefined && input.expiresAt !== null) {
    body.expires_at = input.expiresAt;
  }
  const response = await authorizedFetch('/api/admin/gift-cards', postJson(body));
  return expectSingle(response, await readJson(response), parseGiftCard, 'Unexpected gift card payload');
}
