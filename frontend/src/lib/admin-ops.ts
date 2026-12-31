import {authorizedFetch} from '@/lib/auth';
import {parseMasterPayout, type MasterPayout} from '@/lib/master-ops';

export type AdminPayout = MasterPayout;

// Buyer RMA is available once the parcel left the maker (14-day EU window is enforced by the API).
export const RETURN_REQUEST_STATUSES: readonly string[] = ['shipped', 'delivered', 'completed'];

export function canRequestReturn(status: string): boolean {
  return RETURN_REQUEST_STATUSES.includes(status);
}

export interface ReturnRequest {
  id: number;
  sub_order_id: number;
  buyer_id: number;
  reason: string;
  comment: string;
  status: string;
  refund_amount: string;
  restock_items: boolean;
  created_at: string;
  resolved_at: string | null;
}

export interface ReturnCreateInput {
  reason: string;
  comment?: string;
}

export type ReturnResolveAction = 'refund' | 'reject';

export interface ReturnResolveInput {
  action: ReturnResolveAction;
  restockItems?: boolean;
}

export interface PlatformSettings {
  default_commission_rate: string;
  updated_at: string;
}

export interface AdminShop {
  id: number;
  user_id: number;
  slug: string;
  name: string;
  legal_name: string | null;
  vat_id: string | null;
  is_verified: boolean;
  custom_commission_rate: string | null;
  created_at: string;
}

export interface AdminShopUpdateInput {
  isVerified?: boolean;
  customCommissionRate?: string | null;
  clearCustomCommission?: boolean;
}

export type PayoutResolveAction = 'pay' | 'reject';

export interface PayoutResolveInput {
  action: PayoutResolveAction;
  reference?: string | null;
  note?: string | null;
}

export interface AuditLogEntry {
  id: number;
  actor_id: number | null;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

export class AdminOpsApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'AdminOpsApiError';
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
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';
const isNullableNumber = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isFinite(value));

function moneyString(value: unknown): string | null {
  if (isString(value) && value.trim() !== '' && Number.isFinite(Number(value))) {
    return value;
  }
  if (isNumber(value)) {
    return value.toFixed(2);
  }
  return null;
}

export function parseReturnRequest(value: unknown): ReturnRequest | null {
  if (!isRecord(value) || !isNumber(value.id) || !isNumber(value.sub_order_id)) {
    return null;
  }
  const refund = moneyString(value.refund_amount);
  if (
    refund === null || !isNumber(value.buyer_id) || !isString(value.reason) ||
    !isString(value.comment) || !isString(value.status) ||
    typeof value.restock_items !== 'boolean' || !isString(value.created_at) ||
    !isNullableString(value.resolved_at)
  ) {
    return null;
  }
  return {
    id: value.id, sub_order_id: value.sub_order_id, buyer_id: value.buyer_id,
    reason: value.reason, comment: value.comment, status: value.status,
    refund_amount: refund, restock_items: value.restock_items,
    created_at: value.created_at, resolved_at: value.resolved_at
  };
}

export function parsePlatformSettings(value: unknown): PlatformSettings | null {
  if (!isRecord(value)) {
    return null;
  }
  const rate = moneyString(value.default_commission_rate);
  if (rate === null || !isString(value.updated_at)) {
    return null;
  }
  return {default_commission_rate: rate, updated_at: value.updated_at};
}

export function parseAdminShop(value: unknown): AdminShop | null {
  if (!isRecord(value) || !isNumber(value.id) || !isNumber(value.user_id)) {
    return null;
  }
  const customRate =
    value.custom_commission_rate === null ? null : moneyString(value.custom_commission_rate);
  if (
    !isString(value.slug) || !isString(value.name) || !isNullableString(value.legal_name) ||
    !isNullableString(value.vat_id) || typeof value.is_verified !== 'boolean' ||
    customRate === null && value.custom_commission_rate !== null ||
    !isString(value.created_at)
  ) {
    return null;
  }
  return {
    id: value.id, user_id: value.user_id, slug: value.slug, name: value.name,
    legal_name: value.legal_name, vat_id: value.vat_id, is_verified: value.is_verified,
    custom_commission_rate: customRate, created_at: value.created_at
  };
}

export function parseAuditLogEntry(value: unknown): AuditLogEntry | null {
  if (!isRecord(value) || !isNumber(value.id)) {
    return null;
  }
  if (
    !isNullableNumber(value.actor_id) || !isString(value.action) ||
    !isString(value.target_type) || !isString(value.target_id) ||
    !isRecord(value.details) || !isString(value.created_at)
  ) {
    return null;
  }
  return {
    id: value.id, actor_id: value.actor_id, action: value.action,
    target_type: value.target_type, target_id: value.target_id,
    details: value.details, created_at: value.created_at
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
    throw new AdminOpsApiError(response.status, detail);
  }
  return (await response.json()) as unknown;
}

function expectSingle<T>(
  response: Response,
  payload: unknown,
  parse: (raw: unknown) => T | null,
  message: string
): T {
  const parsed = parse(payload);
  if (parsed === null) {
    throw new AdminOpsApiError(response.status, message);
  }
  return parsed;
}

function expectList<T>(
  response: Response,
  payload: unknown,
  parse: (raw: unknown) => T | null,
  listMessage: string,
  itemMessage: string
): T[] {
  if (!Array.isArray(payload)) {
    throw new AdminOpsApiError(response.status, listMessage);
  }
  const items = payload.map(parse);
  if (items.some((item) => item === null)) {
    throw new AdminOpsApiError(response.status, itemMessage);
  }
  return items.filter((item): item is T => item !== null);
}

function jsonRequest(method: string, body: Record<string, unknown>): RequestInit {
  return {
    method,
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  };
}

export async function requestSubOrderReturn(
  subOrderId: number,
  input: ReturnCreateInput
): Promise<ReturnRequest> {
  const response = await authorizedFetch(
    `/api/orders/sub-orders/${subOrderId}/return`,
    jsonRequest('POST', {reason: input.reason, comment: input.comment ?? ''})
  );
  return expectSingle(response, await readJson(response), parseReturnRequest, 'Unexpected return payload');
}

export async function fetchAdminSettings(): Promise<PlatformSettings> {
  const response = await authorizedFetch('/api/admin/settings');
  return expectSingle(
    response,
    await readJson(response),
    parsePlatformSettings,
    'Unexpected platform settings payload'
  );
}

export async function updateAdminSettings(defaultCommissionRate: string): Promise<PlatformSettings> {
  const response = await authorizedFetch(
    '/api/admin/settings',
    jsonRequest('PATCH', {default_commission_rate: defaultCommissionRate})
  );
  return expectSingle(
    response,
    await readJson(response),
    parsePlatformSettings,
    'Unexpected platform settings payload'
  );
}

export async function fetchAdminShops(): Promise<AdminShop[]> {
  const response = await authorizedFetch('/api/admin/shops');
  return expectList(
    response,
    await readJson(response),
    parseAdminShop,
    'Unexpected shop list payload',
    'Unexpected shop payload'
  );
}

export async function updateAdminShop(
  shopId: number,
  input: AdminShopUpdateInput
): Promise<AdminShop> {
  const body: Record<string, unknown> = {};
  if (input.isVerified !== undefined) {
    body.is_verified = input.isVerified;
  }
  if (input.customCommissionRate !== undefined) {
    body.custom_commission_rate = input.customCommissionRate;
  }
  if (input.clearCustomCommission !== undefined) {
    body.clear_custom_commission = input.clearCustomCommission;
  }
  const response = await authorizedFetch(`/api/admin/shops/${shopId}`, jsonRequest('PATCH', body));
  return expectSingle(response, await readJson(response), parseAdminShop, 'Unexpected shop payload');
}

export async function fetchAdminPayouts(): Promise<AdminPayout[]> {
  const response = await authorizedFetch('/api/admin/payouts');
  return expectList(
    response,
    await readJson(response),
    parseMasterPayout,
    'Unexpected payout list payload',
    'Unexpected payout payload'
  );
}

export async function resolveAdminPayout(
  payoutId: number,
  input: PayoutResolveInput
): Promise<AdminPayout> {
  const body: Record<string, unknown> = {action: input.action};
  if (input.reference !== undefined) {
    body.reference = input.reference;
  }
  if (input.note !== undefined) {
    body.note = input.note;
  }
  const response = await authorizedFetch(
    `/api/admin/payouts/${payoutId}`,
    jsonRequest('PATCH', body)
  );
  return expectSingle(response, await readJson(response), parseMasterPayout, 'Unexpected payout payload');
}

export async function fetchAdminReturns(): Promise<ReturnRequest[]> {
  const response = await authorizedFetch('/api/admin/returns');
  return expectList(
    response,
    await readJson(response),
    parseReturnRequest,
    'Unexpected return list payload',
    'Unexpected return payload'
  );
}

export async function resolveAdminReturn(
  returnId: number,
  input: ReturnResolveInput
): Promise<ReturnRequest> {
  const response = await authorizedFetch(
    `/api/admin/returns/${returnId}`,
    jsonRequest('PATCH', {action: input.action, restock_items: input.restockItems ?? false})
  );
  return expectSingle(response, await readJson(response), parseReturnRequest, 'Unexpected return payload');
}

export async function fetchAdminAuditLogs(limit = 50): Promise<AuditLogEntry[]> {
  const response = await authorizedFetch(`/api/admin/audit-logs?limit=${limit}`);
  return expectList(
    response,
    await readJson(response),
    parseAuditLogEntry,
    'Unexpected audit list payload',
    'Unexpected audit log payload'
  );
}
