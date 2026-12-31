import {execFileSync} from 'node:child_process';
import {expect, test, type APIRequestContext, type Page} from '@playwright/test';

const API_URL = 'http://127.0.0.1:8000';
const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? 'handmade-market-db';
const PASSWORD = 'E2ePassword123';
const PRODUCT_PRICE = '49.90';
const ACCESS_TOKEN_STORAGE_KEY = 'handmade-market.access-token';

interface TokenPairPayload {
  access_token: string;
}

interface SeededMarketplace {
  couponCode: string;
  productSlug: string;
  productTitle: string;
}

function authHeader(token: string): Record<string, string> {
  return {Authorization: `Bearer ${token}`};
}

// Roles are never promoted through the public API, so the fixture flips them directly in PostgreSQL.
function promoteRole(email: string, role: 'master' | 'superadmin'): void {
  const sql = `UPDATE users SET role = '${role}' WHERE email = '${email}'`;
  execFileSync(
    'docker',
    [
      'exec',
      DB_CONTAINER,
      'psql',
      '-U',
      'app',
      '-d',
      'handmade_market',
      '-v',
      'ON_ERROR_STOP=1',
      '-tAc',
      sql
    ],
    {encoding: 'utf8'}
  );
}

async function registerThroughApi(request: APIRequestContext, email: string): Promise<string> {
  const response = await request.post(`${API_URL}/api/auth/register`, {
    data: {email, password: PASSWORD, gdpr_accepted: true}
  });
  expect(response.status(), await response.text()).toBe(201);
  const payload = (await response.json()) as TokenPairPayload;
  return payload.access_token;
}

async function seedMarketplace(
  request: APIRequestContext,
  suffix: string
): Promise<SeededMarketplace> {
  const adminEmail = `e2e-admin-${suffix}@example.com`;
  const masterEmail = `e2e-master-${suffix}@example.com`;
  const adminToken = await registerThroughApi(request, adminEmail);
  const masterToken = await registerThroughApi(request, masterEmail);
  promoteRole(adminEmail, 'superadmin');
  promoteRole(masterEmail, 'master');

  const shopResponse = await request.put(`${API_URL}/api/shops/me`, {
    headers: authHeader(masterToken),
    data: {slug: `e2e-shop-${suffix}`, name: `E2E Atelier ${suffix}`}
  });
  expect(shopResponse.status(), await shopResponse.text()).toBe(200);

  const productSlug = `e2e-mug-${suffix}`;
  const productTitle = `E2E Mug ${suffix}`;
  const productResponse = await request.post(`${API_URL}/api/master/products`, {
    headers: authHeader(masterToken),
    data: {
      slug: productSlug,
      title: {en: productTitle, de: productTitle},
      description: {en: 'Seeded by the E2E checkout flow.', de: 'Vom E2E-Checkout erzeugt.'},
      price: PRODUCT_PRICE,
      vat_rate: '19.00',
      stock: 1,
      is_unique: true,
      is_published: true
    }
  });
  expect(productResponse.status(), await productResponse.text()).toBe(201);

  const couponCode = `E2E${suffix.toUpperCase()}`;
  const couponResponse = await request.post(`${API_URL}/api/admin/coupons`, {
    headers: authHeader(adminToken),
    data: {
      code: couponCode,
      discount_type: 'percent',
      discount_value: '100.00',
      min_order_amount: '0.00'
    }
  });
  expect(couponResponse.status(), await couponResponse.text()).toBe(201);

  return {couponCode, productSlug, productTitle};
}

// The fixed bottom banner can cover cart buttons, so the first page load clears it through the UI.
async function dismissCookieBanner(page: Page): Promise<void> {
  const accept = page.getByRole('button', {name: 'Accept all'});
  try {
    await accept.waitFor({state: 'visible', timeout: 5_000});
    await accept.click();
  } catch {
    // Already accepted in this browser profile.
  }
}

test('buyer registers, toggles theme and language, checks out with a 100% coupon and downloads the invoice', async ({
  page,
  request
}) => {
  const suffix = Date.now().toString(36);
  const seeded = await seedMarketplace(request, suffix);
  const buyerEmail = `e2e-buyer-${suffix}@example.com`;

  await page.goto('/en');
  await dismissCookieBanner(page);

  // Theme switcher paints .dark on <html> for Dark and removes it for Light.
  const root = page.locator('html');
  await expect(root).not.toHaveClass(/\bdark\b/);
  await page.getByRole('button', {name: 'Dark', exact: true}).click();
  await expect(root).toHaveClass(/\bdark\b/);
  await expect(page.getByRole('button', {name: 'Dark', exact: true})).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await page.getByRole('button', {name: 'Light', exact: true}).click();
  await expect(root).not.toHaveClass(/\bdark\b/);

  // Language switcher swaps the message bundle and keeps the current page.
  await page.getByRole('link', {name: 'DE', exact: true}).click();
  await expect(page).toHaveURL(/\/de$/);
  await expect(page.getByRole('button', {name: 'Dunkel', exact: true})).toBeVisible();
  await page.getByRole('link', {name: 'EN', exact: true}).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.getByRole('button', {name: 'Dark', exact: true})).toBeVisible();

  await page.goto('/en/register');
  await page.locator('input[name="email"]').fill(buyerEmail);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole('checkbox', {name: /Privacy Policy/}).check();
  await page.getByRole('button', {name: 'Create account', exact: true}).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.getByRole('button', {name: 'Log out', exact: true})).toBeVisible();

  // Catalog search finds the freshly published product and opens its page.
  await page.getByLabel('Search products').fill(seeded.productTitle);
  await page.getByRole('button', {name: 'Search', exact: true}).click();
  await expect(page).toHaveURL(/search=/);
  const productLink = page.getByRole('link', {name: seeded.productTitle, exact: true});
  await expect(productLink).toBeVisible();
  await productLink.click();
  await expect(page).toHaveURL(new RegExp(`/en/products/${seeded.productSlug}$`));
  await expect(page.getByRole('heading', {name: seeded.productTitle, level: 1})).toBeVisible();

  await page.getByRole('button', {name: 'Add to cart', exact: true}).click();
  await expect(page.getByText('Added to your cart.')).toBeVisible();
  await page.getByRole('link', {name: 'Go to cart', exact: true}).click();
  await expect(page).toHaveURL(/\/en\/cart$/);

  // The 100% platform coupon zeroes the payable amount in the preview.
  await expect(page.getByRole('link', {name: seeded.productTitle, exact: true})).toBeVisible();
  await page.locator('input[name="coupon_code"]').fill(seeded.couponCode);
  await page.getByRole('button', {name: 'Apply codes', exact: true}).click();
  await expect(page.getByText('Coupon discount', {exact: true})).toBeVisible();
  const toPayRow = page.locator('dl > div').filter({hasText: 'To pay'});
  await expect(toPayRow.locator('dd')).toHaveText('€0.00');

  await page.locator('input[name="full_name"]').fill('E2E Buyer');
  await page.locator('input[name="street"]').fill('Teststrasse 1');
  await page.locator('input[name="postal_code"]').fill('10115');
  await page.locator('input[name="city"]').fill('Berlin');
  await page.locator('input[name="country_code"]').fill('DE');
  // A fully discounted order is marked paid without a gateway redirect and lands on /orders.
  await Promise.all([
    page.waitForURL(/\/en\/orders$/),
    page.getByRole('button', {name: 'Order with obligation to pay', exact: true}).click()
  ]);

  const orderCard = page.locator('article').filter({hasText: seeded.productTitle});
  await expect(orderCard).toBeVisible();
  await expect(orderCard.getByText('Paid', {exact: true}).first()).toBeVisible();
  await expect(orderCard.getByText('€0.00').first()).toBeVisible();

  const invoiceButton = orderCard.getByRole('button', {name: 'Download PDF invoice', exact: true});
  await expect(invoiceButton).toBeVisible();
  const [invoiceResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes('/invoice.pdf') && response.request().method() === 'GET'
    ),
    invoiceButton.click()
  ]);
  expect(invoiceResponse.status()).toBe(200);
  expect(invoiceResponse.headers()['content-type']).toContain('application/pdf');
  // The page turns the body into a blob, so the bytes are re-fetched with the buyer token.
  const accessToken = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    ACCESS_TOKEN_STORAGE_KEY
  );
  expect(accessToken).toBeTruthy();
  const pdfResponse = await request.get(invoiceResponse.url(), {
    headers: authHeader(String(accessToken))
  });
  expect(pdfResponse.status()).toBe(200);
  const pdfBytes = await pdfResponse.body();
  expect(pdfBytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  expect(pdfBytes.byteLength).toBeGreaterThan(1000);
});
