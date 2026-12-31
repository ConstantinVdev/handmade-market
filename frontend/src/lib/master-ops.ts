import {authorizedFetch} from '@/lib/auth';
import {parseOrderItem, type OrderItem} from '@/lib/order-parsers';

export type MasterOrderStatus = 'packed' | 'shipped' | 'delivered' | 'completed' | 'cancelled';

export const MASTER_STATUS_ACTIONS: Record<string, readonly MasterOrderStatus[]> = {
  paid: ['packed', 'cancelled'],
  packed: ['shipped'],
  shipped: ['delivered'],
  delivered: ['completed']
};

export interface MasterSubOrder {
  id: number;
  order_id: number;
  order_number: string;
  status: string;
  subtotal_amount: string;
  commission_rate: string;
  commission_amount: string;
  master_payout_amount: string;
  tracking_carrier: string | null;
  tracking_number: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  shipping_address: Record<string, string>;
  items: OrderItem[];
  created_at: string;
}

export interface MasterStatusUpdateInput {
  status: MasterOrderStatus;
  trackingCarrier?: string | null;
  trackingNumber?: string | null;
}

export interface MasterPayout {
  id: number;
  shop_id: number;
  amount: string;
  currency: string;
  status: string;
  payout_method: string;
  reference: string | null;
  note: string | null;
  created_at: string;
  paid_at: string | null;
}

export interface MasterFinanceSummary {
  total_earned: string;
  total_paid_out: string;
  pending_payouts: string;
  available_balance: string;
  payouts: MasterPayout[];
}

export interface MasterPayoutInput {
  amount: string;
  payoutMethod?: string;
  note?: string | null;
}

export interface ProductAnalyticsRow {
  product_id: number;
  slug: string;
  title: Record<string, string>;
  views_count: number;
  likes_count: number;
  cart_adds_count: number;
  units_sold: number;
  revenue: string;
}

export interface MasterAnalytics {
  total_views: number;
  total_likes: number;
  total_cart_adds: number;
  total_orders: number;
  total_revenue: string;
  conversion_rate: string;
  products: ProductAnalyticsRow[];
}

export class MasterOpsApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'MasterOpsApiError';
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

function moneyString(value: unknown): string | null {
  if (isString(value) && value.trim() !== '' && Number.isFinite(Number(value))) {
    return value;
  }
  if (isNumber(value)) {
    return value.toFixed(2);
  }
  return null;
}

function stringRecord(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) {
    return null;
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!isString(entry)) {
      return null;
    }
    result[key] = entry;
  }
  return result;
}

export function parseMasterSubOrder(value: unknown): MasterSubOrder | null {
  if (!isRecord(value) || !isNumber(value.id) || !isNumber(value.order_id)) {
    return null;
  }
  const subtotal = moneyString(value.subtotal_amount);
  const rate = moneyString(value.commission_rate);
  const commission = moneyString(value.commission_amount);
  const payout = moneyString(value.master_payout_amount);
  const address = stringRecord(value.shipping_address);
  if (
    !isString(value.order_number) || !isString(value.status) || subtotal === null ||
    rate === null || commission === null || payout === null || address === null ||
    !isNullableString(value.tracking_carrier) || !isNullableString(value.tracking_number) ||
    !isNullableString(value.shipped_at) || !isNullableString(value.delivered_at) ||
    !isString(value.created_at) || !Array.isArray(value.items)
  ) {
    return null;
  }
  const items = value.items.map(parseOrderItem);
  if (items.some((item) => item === null)) {
    return null;
  }
  return {
    id: value.id, order_id: value.order_id, order_number: value.order_number,
    status: value.status, subtotal_amount: subtotal, commission_rate: rate,
    commission_amount: commission, master_payout_amount: payout,
    tracking_carrier: value.tracking_carrier, tracking_number: value.tracking_number,
    shipped_at: value.shipped_at, delivered_at: value.delivered_at,
    shipping_address: address, items: items.filter((item): item is OrderItem => item !== null),
    created_at: value.created_at
  };
}

export function parseMasterPayout(value: unknown): MasterPayout | null {
  if (!isRecord(value) || !isNumber(value.id) || !isNumber(value.shop_id)) {
    return null;
  }
  const amount = moneyString(value.amount);
  if (
    amount === null || !isString(value.currency) || !isString(value.status) ||
    !isString(value.payout_method) || !isNullableString(value.reference) ||
    !isNullableString(value.note) || !isString(value.created_at) ||
    !isNullableString(value.paid_at)
  ) {
    return null;
  }
  return {
    id: value.id, shop_id: value.shop_id, amount, currency: value.currency, status: value.status,
    payout_method: value.payout_method, reference: value.reference, note: value.note,
    created_at: value.created_at, paid_at: value.paid_at
  };
}

export function parseMasterFinanceSummary(value: unknown): MasterFinanceSummary | null {
  if (!isRecord(value) || !Array.isArray(value.payouts)) {
    return null;
  }
  const totalEarned = moneyString(value.total_earned);
  const totalPaidOut = moneyString(value.total_paid_out);
  const pendingPayouts = moneyString(value.pending_payouts);
  const availableBalance = moneyString(value.available_balance);
  if (
    totalEarned === null || totalPaidOut === null || pendingPayouts === null ||
    availableBalance === null
  ) {
    return null;
  }
  const payouts = value.payouts.map(parseMasterPayout);
  if (payouts.some((payout) => payout === null)) {
    return null;
  }
  return {
    total_earned: totalEarned, total_paid_out: totalPaidOut, pending_payouts: pendingPayouts,
    available_balance: availableBalance,
    payouts: payouts.filter((payout): payout is MasterPayout => payout !== null)
  };
}

export function parseProductAnalyticsRow(value: unknown): ProductAnalyticsRow | null {
  if (!isRecord(value) || !isNumber(value.product_id)) {
    return null;
  }
  const title = stringRecord(value.title);
  const revenue = moneyString(value.revenue);
  if (
    title === null || revenue === null || !isString(value.slug) ||
    !isCount(value.views_count) || !isCount(value.likes_count) ||
    !isCount(value.cart_adds_count) || !isCount(value.units_sold)
  ) {
    return null;
  }
  return {
    product_id: value.product_id, slug: value.slug, title, views_count: value.views_count,
    likes_count: value.likes_count, cart_adds_count: value.cart_adds_count,
    units_sold: value.units_sold, revenue
  };
}

export function parseMasterAnalytics(value: unknown): MasterAnalytics | null {
  if (!isRecord(value) || !Array.isArray(value.products)) {
    return null;
  }
  const totalRevenue = moneyString(value.total_revenue);
  const conversionRate = moneyString(value.conversion_rate);
  if (
    totalRevenue === null || conversionRate === null || !isCount(value.total_views) ||
    !isCount(value.total_likes) || !isCount(value.total_cart_adds) ||
    !isCount(value.total_orders)
  ) {
    return null;
  }
  const products = value.products.map(parseProductAnalyticsRow);
  if (products.some((row) => row === null)) {
    return null;
  }
  return {
    total_views: value.total_views, total_likes: value.total_likes,
    total_cart_adds: value.total_cart_adds, total_orders: value.total_orders,
    total_revenue: totalRevenue, conversion_rate: conversionRate,
    products: products.filter((row): row is ProductAnalyticsRow => row !== null)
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
    throw new MasterOpsApiError(response.status, detail);
  }
  return (await response.json()) as unknown;
}

function expectSubOrder(response: Response, payload: unknown): MasterSubOrder {
  const subOrder = parseMasterSubOrder(payload);
  if (subOrder === null) {
    throw new MasterOpsApiError(response.status, 'Unexpected master order payload');
  }
  return subOrder;
}

export async function fetchMasterOrders(): Promise<MasterSubOrder[]> {
  const response = await authorizedFetch('/api/master/orders');
  const payload = await readJson(response);
  if (!Array.isArray(payload)) {
    throw new MasterOpsApiError(response.status, 'Unexpected master orders payload');
  }
  const orders = payload.map(parseMasterSubOrder);
  if (orders.some((order) => order === null)) {
    throw new MasterOpsApiError(response.status, 'Unexpected master order payload');
  }
  return orders.filter((order): order is MasterSubOrder => order !== null);
}

export async function updateMasterOrderStatus(
  subOrderId: number,
  input: MasterStatusUpdateInput
): Promise<MasterSubOrder> {
  const body: Record<string, string | null> = {status: input.status};
  if (input.trackingCarrier !== undefined) {
    body.tracking_carrier = input.trackingCarrier;
  }
  if (input.trackingNumber !== undefined) {
    body.tracking_number = input.trackingNumber;
  }
  const response = await authorizedFetch(`/api/master/orders/${subOrderId}/status`, {
    method: 'PATCH',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  });
  return expectSubOrder(response, await readJson(response));
}

export async function fetchMasterFinance(): Promise<MasterFinanceSummary> {
  const response = await authorizedFetch('/api/master/finance');
  const summary = parseMasterFinanceSummary(await readJson(response));
  if (summary === null) {
    throw new MasterOpsApiError(response.status, 'Unexpected master finance payload');
  }
  return summary;
}

export async function requestMasterPayout(input: MasterPayoutInput): Promise<MasterPayout> {
  const response = await authorizedFetch('/api/master/payouts', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      amount: input.amount,
      payout_method: input.payoutMethod ?? 'paypal',
      note: input.note ?? null
    })
  });
  const payout = parseMasterPayout(await readJson(response));
  if (payout === null) {
    throw new MasterOpsApiError(response.status, 'Unexpected payout payload');
  }
  return payout;
}

export async function fetchMasterAnalytics(): Promise<MasterAnalytics> {
  const response = await authorizedFetch('/api/master/analytics');
  const analytics = parseMasterAnalytics(await readJson(response));
  if (analytics === null) {
    throw new MasterOpsApiError(response.status, 'Unexpected master analytics payload');
  }
  return analytics;
}
