export interface VariantSnapshot {title: Record<string, string>; attributes: Record<string, string>;}

export interface OrderItem {
  id: number; product_id: number | null; variant_id: number | null;
  title_snapshot: Record<string, string>; variant_snapshot: VariantSnapshot; sku_snapshot: string | null;
  unit_price: string; vat_rate: string; quantity: number; line_total: string;
}

export interface SubOrder {
  id: number; shop_id: number; shop_name: string; shop_slug: string; status: string;
  subtotal_amount: string; commission_rate: string; commission_amount: string;
  master_payout_amount: string; tracking_carrier: string | null; tracking_number: string | null;
  shipped_at: string | null; delivered_at: string | null; items: OrderItem[];
}

export interface Order {
  id: number; order_number: string; status: string; currency: string; total_amount: string;
  coupon_code: string | null; discount_amount: string | null;
  gift_card_code: string | null; gift_card_amount: string | null;
  payment_provider: string; locale: string; reserved_until: string | null; paid_at: string | null;
  shipping_address: Record<string, string>; sub_orders: SubOrder[]; created_at: string;
}

export interface CheckoutResult {order: Order; checkout_url: string;}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number';
const isPositiveInt = (value: unknown): value is number =>
  isNumber(value) && Number.isInteger(value) && value > 0;
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

function moneyString(value: unknown): string | null {
  if (isString(value) && value.trim() !== '' && Number.isFinite(Number(value))) {
    return value;
  }
  if (isNumber(value) && Number.isFinite(value)) {
    return value.toFixed(2);
  }
  return null;
}

function optionalCode(value: unknown): string | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  return isString(value) ? value : undefined;
}

function optionalMoney(value: unknown): string | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  return moneyString(value) ?? undefined;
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

function nullableNumber(value: unknown): number | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  return isNumber(value) ? value : undefined;
}

function parseVariantSnapshot(value: unknown): VariantSnapshot | null {
  if (!isRecord(value)) {
    return {title: {}, attributes: {}};
  }
  const title = value.title === undefined ? {} : stringRecord(value.title);
  const attributes = value.attributes === undefined ? {} : stringRecord(value.attributes);
  return title === null || attributes === null ? null : {title, attributes};
}

export function parseOrderItem(value: unknown): OrderItem | null {
  if (!isRecord(value)) {
    return null;
  }
  const productId = nullableNumber(value.product_id);
  const variantId = nullableNumber(value.variant_id);
  const title = stringRecord(value.title_snapshot);
  const variant = parseVariantSnapshot(value.variant_snapshot);
  const unitPrice = moneyString(value.unit_price);
  const vatRate = moneyString(value.vat_rate);
  const lineTotal = moneyString(value.line_total);
  if (
    !isNumber(value.id) || productId === undefined || variantId === undefined || title === null ||
    variant === null || unitPrice === null || vatRate === null || lineTotal === null ||
    !isPositiveInt(value.quantity) || !isNullableString(value.sku_snapshot)
  ) {
    return null;
  }
  return {
    id: value.id, product_id: productId, variant_id: variantId, title_snapshot: title,
    variant_snapshot: variant, sku_snapshot: value.sku_snapshot, unit_price: unitPrice,
    vat_rate: vatRate, quantity: value.quantity, line_total: lineTotal
  };
}

export function parseSubOrder(value: unknown): SubOrder | null {
  if (!isRecord(value) || !isNumber(value.id) || !isNumber(value.shop_id)) {
    return null;
  }
  const subtotal = moneyString(value.subtotal_amount);
  const rate = moneyString(value.commission_rate);
  const commission = moneyString(value.commission_amount);
  const payout = moneyString(value.master_payout_amount);
  if (
    !isString(value.shop_name) || !isString(value.shop_slug) || !isString(value.status) ||
    subtotal === null || rate === null || commission === null || payout === null ||
    !isNullableString(value.tracking_carrier) || !isNullableString(value.tracking_number) ||
    !isNullableString(value.shipped_at) || !isNullableString(value.delivered_at) ||
    !Array.isArray(value.items)
  ) {
    return null;
  }
  const items = value.items.map(parseOrderItem);
  if (items.some((item) => item === null)) {
    return null;
  }
  return {
    id: value.id, shop_id: value.shop_id, shop_name: value.shop_name, shop_slug: value.shop_slug,
    status: value.status, subtotal_amount: subtotal, commission_rate: rate,
    commission_amount: commission, master_payout_amount: payout,
    tracking_carrier: value.tracking_carrier, tracking_number: value.tracking_number,
    shipped_at: value.shipped_at, delivered_at: value.delivered_at,
    items: items.filter((item): item is OrderItem => item !== null)
  };
}

export function parseOrder(value: unknown): Order | null {
  if (!isRecord(value) || !isNumber(value.id)) {
    return null;
  }
  const total = moneyString(value.total_amount);
  const shipping = stringRecord(value.shipping_address);
  // Promotion fields are optional so older order payloads keep parsing.
  const couponCode = optionalCode(value.coupon_code);
  const giftCardCode = optionalCode(value.gift_card_code);
  const discount = optionalMoney(value.discount_amount);
  const giftCardAmount = optionalMoney(value.gift_card_amount);
  if (
    !isString(value.order_number) || !isString(value.status) || !isString(value.currency) ||
    total === null || !isString(value.payment_provider) || !isString(value.locale) ||
    shipping === null || !isNullableString(value.reserved_until) ||
    !isNullableString(value.paid_at) || !isString(value.created_at) ||
    !Array.isArray(value.sub_orders) || couponCode === undefined ||
    giftCardCode === undefined || discount === undefined || giftCardAmount === undefined
  ) {
    return null;
  }
  const subOrders = value.sub_orders.map(parseSubOrder);
  if (subOrders.some((entry) => entry === null)) {
    return null;
  }
  return {
    id: value.id, order_number: value.order_number, status: value.status, currency: value.currency,
    total_amount: total, coupon_code: couponCode, discount_amount: discount,
    gift_card_code: giftCardCode, gift_card_amount: giftCardAmount,
    payment_provider: value.payment_provider, locale: value.locale,
    reserved_until: value.reserved_until, paid_at: value.paid_at, shipping_address: shipping,
    sub_orders: subOrders.filter((entry): entry is SubOrder => entry !== null),
    created_at: value.created_at
  };
}

export function parseCheckoutResult(value: unknown): CheckoutResult | null {
  if (!isRecord(value) || !isString(value.checkout_url) || value.checkout_url === '') {
    return null;
  }
  const order = parseOrder(value.order);
  return order === null ? null : {order, checkout_url: value.checkout_url};
}
