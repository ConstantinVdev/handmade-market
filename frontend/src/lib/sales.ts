import {authorizedFetch, type LocalizedText} from '@/lib/auth';

export interface SaleCampaign {
  id: number;
  shop_id: number | null;
  category_id: number | null;
  product_id: number | null;
  name: Record<string, string>;
  discount_percent: string;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  created_at: string;
}

export interface SaleCampaignCreateInput {
  name: LocalizedText;
  discountPercent: string;
  categoryId?: number | null;
  productId?: number | null;
  shopId?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
}

export interface SaleCampaignUpdateInput {
  name?: LocalizedText;
  discountPercent?: string;
  categoryId?: number | null;
  shopId?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
  clearWindow?: boolean;
}

export interface SaleCampaignFormDraft {
  nameEn: string;
  nameDe: string;
  discountPercent: string;
  categoryId: string;
  productId: string;
  startsAt: string;
  endsAt: string;
}

export class SaleApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'SaleApiError';
    this.status = status;
    this.detail = detail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
const isString = (value: unknown): value is string => typeof value === 'string';
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';
const isNullableCount = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isInteger(value) && value > 0);
const isStringMap = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every(isString);

function moneyString(value: unknown): string | null {
  if (isString(value) && value.trim() !== '' && Number.isFinite(Number(value))) {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value.toFixed(2);
  }
  return null;
}

// Percent values arrive as Decimal strings ("20.00") and are shown without trailing zeros.
export function formatPercentValue(value: number | string): string {
  const amount = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(amount)) {
    return typeof value === 'string' ? value : '';
  }
  return String(Number(amount.toFixed(2)));
}

export function parseSaleCampaign(value: unknown): SaleCampaign | null {
  if (!isRecord(value) || typeof value.id !== 'number' || !Number.isInteger(value.id)) {
    return null;
  }
  const percent = moneyString(value.discount_percent);
  if (
    !isNullableCount(value.shop_id) || !isNullableCount(value.category_id) ||
    !isNullableCount(value.product_id) || !isStringMap(value.name) || percent === null ||
    !isNullableString(value.starts_at) || !isNullableString(value.ends_at) ||
    typeof value.is_active !== 'boolean' || !isString(value.created_at)
  ) {
    return null;
  }
  return {
    id: value.id, shop_id: value.shop_id, category_id: value.category_id,
    product_id: value.product_id, name: value.name,
    discount_percent: percent, starts_at: value.starts_at, ends_at: value.ends_at,
    is_active: value.is_active, created_at: value.created_at
  };
}

function draftIsoDate(value: string): string | null | undefined {
  if (value.trim() === '') {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

// Drafts are raw <input> strings: blank optional fields become null, bad values reject the draft.
export function buildSaleCampaignCreateInput(
  draft: SaleCampaignFormDraft
): SaleCampaignCreateInput | null {
  const nameEn = draft.nameEn.trim();
  const nameDe = draft.nameDe.trim();
  const percent = draft.discountPercent.trim() === '' ? Number.NaN : Number(draft.discountPercent);
  const startsAt = draftIsoDate(draft.startsAt);
  const endsAt = draftIsoDate(draft.endsAt);
  const categoryId = draft.categoryId.trim() === '' ? null : Number(draft.categoryId);
  const productId = draft.productId.trim() === '' ? null : Number(draft.productId);
  if (
    (nameEn === '' && nameDe === '') || !Number.isFinite(percent) ||
    percent <= 0 || percent > 100 || startsAt === undefined || endsAt === undefined ||
    (categoryId !== null && (!Number.isInteger(categoryId) || categoryId <= 0)) ||
    (productId !== null && (!Number.isInteger(productId) || productId <= 0)) ||
    (startsAt !== null && endsAt !== null && endsAt <= startsAt)
  ) {
    return null;
  }
  const name: LocalizedText = {};
  if (nameEn !== '') {
    name.en = nameEn;
  }
  if (nameDe !== '') {
    name.de = nameDe;
  }
  return {
    name, discountPercent: percent.toFixed(2), categoryId, productId, startsAt, endsAt,
    isActive: true
  };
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
    throw new SaleApiError(response.status, detail);
  }
  return (await response.json()) as unknown;
}

function expectSingle(response: Response, payload: unknown): SaleCampaign {
  const parsed = parseSaleCampaign(payload);
  if (parsed === null) {
    throw new SaleApiError(response.status, 'Unexpected sale campaign payload');
  }
  return parsed;
}

function expectList(response: Response, payload: unknown): SaleCampaign[] {
  if (!Array.isArray(payload)) {
    throw new SaleApiError(response.status, 'Unexpected sale campaign list payload');
  }
  const items = payload.map(parseSaleCampaign);
  if (items.some((item) => item === null)) {
    throw new SaleApiError(response.status, 'Unexpected sale campaign payload');
  }
  return items.filter((item): item is SaleCampaign => item !== null);
}

function jsonRequest(method: 'POST' | 'PATCH', body: Record<string, unknown>): RequestInit {
  return {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)};
}

function createBody(input: SaleCampaignCreateInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: input.name,
    discount_percent: input.discountPercent,
    is_active: input.isActive ?? true
  };
  if (input.categoryId !== undefined && input.categoryId !== null) {
    body.category_id = input.categoryId;
  }
  if (input.productId !== undefined && input.productId !== null) {
    body.product_id = input.productId;
  }
  if (input.shopId !== undefined && input.shopId !== null) {
    body.shop_id = input.shopId;
  }
  if (input.startsAt !== undefined && input.startsAt !== null) {
    body.starts_at = input.startsAt;
  }
  if (input.endsAt !== undefined && input.endsAt !== null) {
    body.ends_at = input.endsAt;
  }
  return body;
}

// PATCH is partial: only the provided keys go out, so a toggle keeps the rest of the sale intact.
function updateBody(input: SaleCampaignUpdateInput): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (input.name !== undefined) {
    body.name = input.name;
  }
  if (input.discountPercent !== undefined) {
    body.discount_percent = input.discountPercent;
  }
  if (input.isActive !== undefined) {
    body.is_active = input.isActive;
  }
  if (input.categoryId !== undefined) {
    body.category_id = input.categoryId;
  }
  if (input.shopId !== undefined) {
    body.shop_id = input.shopId;
  }
  if (input.startsAt !== undefined) {
    body.starts_at = input.startsAt;
  }
  if (input.endsAt !== undefined) {
    body.ends_at = input.endsAt;
  }
  if (input.clearWindow === true) {
    body.clear_window = true;
  }
  return body;
}

function campaignPath(base: string, campaignId?: number): string {
  return campaignId === undefined ? base : `${base}/${encodeURIComponent(String(campaignId))}`;
}

export async function fetchMasterSales(): Promise<SaleCampaign[]> {
  const response = await authorizedFetch(campaignPath('/api/master/sales'));
  return expectList(response, await readJson(response));
}

export async function createMasterSale(input: SaleCampaignCreateInput): Promise<SaleCampaign> {
  const response = await authorizedFetch(
    campaignPath('/api/master/sales'), jsonRequest('POST', createBody(input))
  );
  return expectSingle(response, await readJson(response));
}

export async function updateMasterSale(
  campaignId: number, input: SaleCampaignUpdateInput
): Promise<SaleCampaign> {
  const response = await authorizedFetch(
    campaignPath('/api/master/sales', campaignId), jsonRequest('PATCH', updateBody(input))
  );
  return expectSingle(response, await readJson(response));
}

export async function fetchAdminSales(): Promise<SaleCampaign[]> {
  const response = await authorizedFetch(campaignPath('/api/admin/sales'));
  return expectList(response, await readJson(response));
}

export async function createAdminSale(input: SaleCampaignCreateInput): Promise<SaleCampaign> {
  const response = await authorizedFetch(
    campaignPath('/api/admin/sales'), jsonRequest('POST', createBody(input))
  );
  return expectSingle(response, await readJson(response));
}

export async function updateAdminSale(
  campaignId: number, input: SaleCampaignUpdateInput
): Promise<SaleCampaign> {
  const response = await authorizedFetch(
    campaignPath('/api/admin/sales', campaignId), jsonRequest('PATCH', updateBody(input))
  );
  return expectSingle(response, await readJson(response));
}

