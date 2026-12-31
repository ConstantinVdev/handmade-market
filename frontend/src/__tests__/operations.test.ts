import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  AdminOpsApiError,
  canRequestReturn,
  fetchAdminAuditLogs,
  fetchAdminPayouts,
  fetchAdminReturns,
  fetchAdminSettings,
  fetchAdminShops,
  requestSubOrderReturn,
  resolveAdminPayout,
  resolveAdminReturn,
  updateAdminSettings,
  updateAdminShop
} from '@/lib/admin-ops';
import {
  MASTER_STATUS_ACTIONS,
  MasterOpsApiError,
  fetchMasterAnalytics,
  fetchMasterFinance,
  fetchMasterOrders,
  requestMasterPayout,
  updateMasterOrderStatus
} from '@/lib/master-ops';

function readMessages(locale: 'en' | 'de'): Record<string, Record<string, string>> {
  const path = fileURLToPath(new URL(`../../messages/${locale}.json`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, string>>;
}

function readManifest(): Record<string, unknown> {
  const path = fileURLToPath(new URL('../../public/manifest.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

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

function installFakeWindow(): void {
  vi.stubGlobal('window', {
    localStorage: createMemoryStorage(),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true
  });
}

interface CapturedRequest {
  url: string;
  init: RequestInit | undefined;
}

function stubJsonResponse(body: unknown, status = 200): CapturedRequest[] {
  const captured: CapturedRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({url: String(input), init});
      return {ok: status >= 200 && status < 300, status, json: async () => body};
    })
  );
  return captured;
}

function sentBody(captured: CapturedRequest[], index = 0): Record<string, unknown> {
  return JSON.parse(String(captured[index]?.init?.body)) as Record<string, unknown>;
}

const NEW_KEYS: Record<string, string[]> = {
  Header: ['masterOrders', 'adminPanel'],
  Orders: [
    'requestReturn', 'returnReasonLabel', 'returnReasonPlaceholder', 'returnReasonHint',
    'returnReasonInvalid', 'returnCommentLabel', 'returnCommentPlaceholder', 'returnSubmit',
    'returnSubmitting', 'returnCancel', 'returnSubmitError', 'returnRequestedStatus'
  ],
  MasterOps: [
    'title', 'subtitle', 'loading', 'loginRequired', 'toLogin', 'accessDenied', 'loadError',
    'tabOrders', 'tabFinance', 'tabAnalytics', 'ordersEmpty', 'orderNumber', 'customer',
    'payoutAmount', 'commission', 'tracking', 'trackingCarrierLabel', 'trackingNumberLabel',
    'trackingHint', 'statusPaid', 'statusPacked', 'statusShipped', 'statusDelivered',
    'statusCompleted', 'statusReturnRequested', 'statusRefunded', 'statusCancelled',
    'statusUnknown', 'actionPack', 'actionShip', 'actionDeliver', 'actionComplete',
    'actionCancel', 'actionShipSubmit', 'actionSubmitting', 'statusError', 'trackingRequired',
    'balanceAvailable', 'totalEarned', 'totalPaidOut', 'pendingPayouts', 'payoutAmountLabel',
    'payoutMethodLabel', 'payoutMethodPaypal', 'payoutMethodBank', 'payoutNoteLabel',
    'payoutNotePlaceholder', 'payoutSubmit', 'payoutSubmitting', 'payoutSuccess', 'payoutError',
    'payoutsTitle', 'payoutsEmpty', 'payoutStatusRequested', 'payoutStatusPaid',
    'payoutStatusRejected', 'payoutCreatedAt', 'payoutPaidAt', 'analyticsTitle',
    'analyticsViews', 'analyticsLikes', 'analyticsCartAdds', 'analyticsOrders',
    'analyticsRevenue', 'analyticsConversion', 'conversionValue', 'productsTitle',
    'productsEmpty', 'columnProduct', 'columnViews', 'columnLikes', 'columnCartAdds',
    'columnUnitsSold', 'columnRevenue'
  ],
  Admin: [
    'title', 'subtitle', 'loading', 'loginRequired', 'toLogin', 'accessDenied', 'loadError',
    'tabSettings', 'tabShops', 'tabPayouts', 'tabReturns', 'tabAudit', 'settingsTitle',
    'settingsCommissionLabel', 'settingsUpdatedAt', 'save', 'saving', 'saved', 'saveError',
    'shopsTitle', 'shopsEmpty', 'shopVerified', 'shopUnverified', 'shopVerify', 'shopUnverify',
    'shopCommissionLabel', 'shopCommissionPlaceholder', 'shopCommissionSave',
    'shopCommissionReset', 'shopsError', 'payoutsTitle', 'payoutsEmpty', 'payoutShop',
    'payoutAmount', 'payoutMethod', 'payoutReferenceLabel', 'payoutNoteLabel', 'payoutPay',
    'payoutReject', 'payoutsError', 'payoutStatusRequested', 'payoutStatusPaid',
    'payoutStatusRejected', 'returnsTitle', 'returnsEmpty', 'returnSubOrder', 'returnReason',
    'returnComment', 'returnRefund', 'returnRestockLabel', 'returnApprove', 'returnReject',
    'returnsError', 'returnStatusRequested', 'returnStatusApproved', 'returnStatusRejected',
    'returnStatusRefunded', 'auditTitle', 'auditEmpty', 'auditAction', 'auditTarget',
    'auditActor', 'auditSystem', 'auditDetails', 'auditCreatedAt'
  ]
};

describe('operations messages', () => {
  it('keeps every operations namespace identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    for (const namespace of Object.keys(NEW_KEYS)) {
      expect(Object.keys(de[namespace]).sort(), namespace).toEqual(
        Object.keys(en[namespace]).sort()
      );
    }
  });

  it('defines every operations key in both locales', () => {
    for (const locale of ['en', 'de'] as const) {
      const messages = readMessages(locale);
      for (const [namespace, keys] of Object.entries(NEW_KEYS)) {
        const bundle = messages[namespace];
        expect(Object.keys(bundle), `${locale}.${namespace}`).toEqual(expect.arrayContaining(keys));
        for (const key of keys) {
          expect(bundle[key]?.trim(), `${locale}.${namespace}.${key}`).not.toBe('');
        }
      }
    }
  });
});

describe('PWA manifest', () => {
  it('declares the installable cabinet manifest', () => {
    const manifest = readManifest();
    expect(manifest.name).toBe('Handmade-Market');
    expect(manifest.short_name).toBe('Handmade');
    expect(manifest.start_url).toBe('/en');
    expect(manifest.display).toBe('standalone');
    expect(typeof manifest.theme_color).toBe('string');
  });
});

const orderItemFixture = {
  id: 11, product_id: 3, variant_id: 7, title_snapshot: {en: 'Blue mug', de: 'Blaue Tasse'},
  variant_snapshot: {title: {en: 'Large'}, attributes: {size: '350 ml'}},
  sku_snapshot: 'MUG-L', unit_price: '20.10', vat_rate: '19.00', quantity: 2, line_total: '40.20'
};

const masterSubOrderFixture = {
  id: 5, order_id: 9, order_number: 'HM-0009', status: 'packed',
  subtotal_amount: '40.20', commission_rate: '10.00', commission_amount: '4.02',
  master_payout_amount: '36.18', tracking_carrier: null, tracking_number: null,
  shipped_at: null, delivered_at: null,
  shipping_address: {
    full_name: 'Ada Lovelace', street: 'Main Street 1', city: 'Berlin', postal_code: '10115',
    country_code: 'DE'
  },
  items: [orderItemFixture], created_at: '2026-01-02T09:59:00Z'
};

const payoutFixture = {
  id: 4, shop_id: 2, amount: '36.18', currency: 'EUR', status: 'requested',
  payout_method: 'paypal', reference: null, note: null,
  created_at: '2026-01-03T10:00:00Z', paid_at: null
};

const masterFinanceFixture = {
  total_earned: '100.00', total_paid_out: '30.00', pending_payouts: '20.00',
  available_balance: '50.00', payouts: [payoutFixture]
};

const masterAnalyticsFixture = {
  total_views: 120, total_likes: 8, total_cart_adds: 5, total_orders: 2,
  total_revenue: '80.40', conversion_rate: '1.67',
  products: [
    {
      product_id: 3, slug: 'blue-mug', title: {en: 'Blue mug', de: 'Blaue Tasse'},
      views_count: 120, likes_count: 8, cart_adds_count: 5, units_sold: 2, revenue: '80.40'
    }
  ]
};

function setupApi(body: unknown, status = 200): CapturedRequest[] {
  installFakeWindow();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
  return stubJsonResponse(body, status);
}

describe('master ops API', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reads the master sub-orders from GET /api/master/orders', async () => {
    const captured = setupApi([masterSubOrderFixture]);

    const orders = await fetchMasterOrders();

    expect(captured[0]?.url).toBe('https://api.example.test/api/master/orders');
    expect(orders).toHaveLength(1);
    expect(orders[0]?.order_number).toBe('HM-0009');
    expect(orders[0]?.master_payout_amount).toBe('36.18');
    expect(orders[0]?.items[0]?.variant_snapshot.attributes).toEqual({size: '350 ml'});
  });

  it('patches the sub-order status with tracking data', async () => {
    const shipped = {
      ...masterSubOrderFixture, status: 'shipped', tracking_carrier: 'DHL',
      tracking_number: '1234567890', shipped_at: '2026-01-03T08:00:00Z'
    };
    const captured = setupApi(shipped);

    const result = await updateMasterOrderStatus(5, {
      status: 'shipped',
      trackingCarrier: 'DHL',
      trackingNumber: '1234567890'
    });

    expect(captured[0]?.url).toBe('https://api.example.test/api/master/orders/5/status');
    expect(captured[0]?.init?.method).toBe('PATCH');
    expect(sentBody(captured)).toEqual({
      status: 'shipped',
      tracking_carrier: 'DHL',
      tracking_number: '1234567890'
    });
    expect(result.status).toBe('shipped');
    expect(result.tracking_number).toBe('1234567890');
  });

  it('reads the finance summary from GET /api/master/finance', async () => {
    const captured = setupApi(masterFinanceFixture);

    const summary = await fetchMasterFinance();

    expect(captured[0]?.url).toBe('https://api.example.test/api/master/finance');
    expect(summary.available_balance).toBe('50.00');
    expect(summary.payouts[0]?.payout_method).toBe('paypal');
  });

  it('posts a payout request to /api/master/payouts', async () => {
    const captured = setupApi(payoutFixture, 201);

    const payout = await requestMasterPayout({amount: '36.18', payoutMethod: 'bank', note: 'Rent'});

    expect(captured[0]?.url).toBe('https://api.example.test/api/master/payouts');
    expect(captured[0]?.init?.method).toBe('POST');
    expect(sentBody(captured)).toEqual({amount: '36.18', payout_method: 'bank', note: 'Rent'});
    expect(payout.amount).toBe('36.18');
  });

  it('reads the shop analytics from GET /api/master/analytics', async () => {
    const captured = setupApi(masterAnalyticsFixture);

    const analytics = await fetchMasterAnalytics();

    expect(captured[0]?.url).toBe('https://api.example.test/api/master/analytics');
    expect(analytics.total_orders).toBe(2);
    expect(analytics.conversion_rate).toBe('1.67');
    expect(analytics.products[0]?.title.de).toBe('Blaue Tasse');
  });

  it('surfaces a rejected transition as a 409 master ops error', async () => {
    setupApi({detail: 'Sub order cannot move to this status'}, 409);

    await expect(updateMasterOrderStatus(5, {status: 'completed'})).rejects.toMatchObject({
      name: 'MasterOpsApiError',
      status: 409
    });
    await expect(updateMasterOrderStatus(5, {status: 'completed'})).rejects.toBeInstanceOf(
      MasterOpsApiError
    );
  });

  it('tracks the strict sub-order state machine', () => {
    expect(MASTER_STATUS_ACTIONS.paid).toEqual(['packed', 'cancelled']);
    expect(MASTER_STATUS_ACTIONS.packed).toEqual(['shipped']);
    expect(MASTER_STATUS_ACTIONS.shipped).toEqual(['delivered']);
    expect(MASTER_STATUS_ACTIONS.delivered).toEqual(['completed']);
    expect(MASTER_STATUS_ACTIONS.cancelled).toBeUndefined();
  });
});

const settingsFixture = {default_commission_rate: '10.00', updated_at: '2026-01-01T00:00:00Z'};

const adminShopFixture = {
  id: 2, user_id: 7, slug: 'clay-studio', name: 'Clay Studio', legal_name: 'Clay GmbH',
  vat_id: 'DE123456789', is_verified: false, custom_commission_rate: null,
  created_at: '2026-01-01T00:00:00Z'
};

const returnRequestFixture = {
  id: 6, sub_order_id: 5, buyer_id: 3, reason: 'Damaged in transit', comment: 'Cracked handle',
  status: 'requested', refund_amount: '40.20', restock_items: false,
  created_at: '2026-01-04T09:00:00Z', resolved_at: null
};

const auditLogFixture = {
  id: 9, actor_id: 1, action: 'payout.resolved', target_type: 'payout', target_id: '4',
  details: {action: 'pay', reference: 'REF-1'}, created_at: '2026-01-05T10:00:00Z'
};

describe('admin ops API', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('allows returns only after the parcel left the maker', () => {
    expect(canRequestReturn('shipped')).toBe(true);
    expect(canRequestReturn('delivered')).toBe(true);
    expect(canRequestReturn('completed')).toBe(true);
    expect(canRequestReturn('paid')).toBe(false);
    expect(canRequestReturn('return_requested')).toBe(false);
  });

  it('posts a buyer return request for a sub-order', async () => {
    const captured = setupApi(returnRequestFixture, 201);

    const created = await requestSubOrderReturn(5, {
      reason: 'Damaged in transit',
      comment: 'Cracked'
    });

    expect(captured[0]?.url).toBe('https://api.example.test/api/orders/sub-orders/5/return');
    expect(captured[0]?.init?.method).toBe('POST');
    expect(sentBody(captured)).toEqual({reason: 'Damaged in transit', comment: 'Cracked'});
    expect(created.status).toBe('requested');
    expect(created.refund_amount).toBe('40.20');
  });

  it('reads and patches the platform commission settings', async () => {
    const read = setupApi(settingsFixture);
    const settings = await fetchAdminSettings();
    expect(read[0]?.url).toBe('https://api.example.test/api/admin/settings');
    expect(settings.default_commission_rate).toBe('10.00');

    const patched = setupApi({default_commission_rate: '12.50', updated_at: '2026-01-06T10:00:00Z'});
    const updated = await updateAdminSettings('12.50');
    expect(patched[0]?.init?.method).toBe('PATCH');
    expect(sentBody(patched)).toEqual({default_commission_rate: '12.50'});
    expect(updated.default_commission_rate).toBe('12.50');
  });

  it('lists shops and patches verification plus a custom commission', async () => {
    const read = setupApi([adminShopFixture]);
    const shops = await fetchAdminShops();
    expect(read[0]?.url).toBe('https://api.example.test/api/admin/shops');
    expect(shops[0]?.slug).toBe('clay-studio');
    expect(shops[0]?.custom_commission_rate).toBeNull();

    const patched = setupApi({
      ...adminShopFixture,
      is_verified: true,
      custom_commission_rate: '7.50'
    });
    const updated = await updateAdminShop(2, {isVerified: true, customCommissionRate: '7.50'});
    expect(patched[0]?.url).toBe('https://api.example.test/api/admin/shops/2');
    expect(patched[0]?.init?.method).toBe('PATCH');
    expect(sentBody(patched)).toEqual({is_verified: true, custom_commission_rate: '7.50'});
    expect(updated.is_verified).toBe(true);
    expect(updated.custom_commission_rate).toBe('7.50');
  });

  it('lists payout requests and resolves them', async () => {
    const read = setupApi([payoutFixture]);
    const payouts = await fetchAdminPayouts();
    expect(read[0]?.url).toBe('https://api.example.test/api/admin/payouts');
    expect(payouts[0]?.status).toBe('requested');

    const patched = setupApi({
      ...payoutFixture,
      status: 'paid',
      reference: 'PP-1',
      paid_at: '2026-01-07T12:00:00Z'
    });
    const resolved = await resolveAdminPayout(4, {
      action: 'pay',
      reference: 'PP-1',
      note: 'Sent via PayPal'
    });
    expect(patched[0]?.url).toBe('https://api.example.test/api/admin/payouts/4');
    expect(patched[0]?.init?.method).toBe('PATCH');
    expect(sentBody(patched)).toEqual({
      action: 'pay',
      reference: 'PP-1',
      note: 'Sent via PayPal'
    });
    expect(resolved.status).toBe('paid');
    expect(resolved.reference).toBe('PP-1');
  });

  it('lists return requests and resolves them with a restock flag', async () => {
    const read = setupApi([returnRequestFixture]);
    const requests = await fetchAdminReturns();
    expect(read[0]?.url).toBe('https://api.example.test/api/admin/returns');
    expect(requests[0]?.reason).toBe('Damaged in transit');

    const patched = setupApi({
      ...returnRequestFixture,
      status: 'refunded',
      restock_items: true,
      resolved_at: '2026-01-08T12:00:00Z'
    });
    const resolved = await resolveAdminReturn(6, {action: 'refund', restockItems: true});
    expect(patched[0]?.url).toBe('https://api.example.test/api/admin/returns/6');
    expect(patched[0]?.init?.method).toBe('PATCH');
    expect(sentBody(patched)).toEqual({action: 'refund', restock_items: true});
    expect(resolved.status).toBe('refunded');
    expect(resolved.restock_items).toBe(true);
  });

  it('reads the audit trail with the requested limit', async () => {
    const captured = setupApi([auditLogFixture]);

    const entries = await fetchAdminAuditLogs(20);

    expect(captured[0]?.url).toBe('https://api.example.test/api/admin/audit-logs?limit=20');
    expect(entries[0]?.action).toBe('payout.resolved');
    expect(entries[0]?.details).toEqual({action: 'pay', reference: 'REF-1'});
  });

  it('reports a forbidden admin call as an AdminOpsApiError', async () => {
    setupApi({detail: 'Superadmin role required'}, 403);

    await expect(fetchAdminShops()).rejects.toBeInstanceOf(AdminOpsApiError);
    await expect(fetchAdminShops()).rejects.toMatchObject({status: 403});
  });
});
