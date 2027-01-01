# Handmade-Market — Multi-Vendor E-Commerce Platform (EU / US Ready)

Full-stack multi-vendor marketplace built with **FastAPI**, **PostgreSQL 16**, and **Next.js 16**. Designed with a unified REST/OpenAPI backend ready for both web storefronts and future iOS/Android seller mobile apps.

---

## Key Features

### Multi-Vendor Checkout & Payments
- **Order Splitting:** Automatically splits a single buyer cart (`Order`) into independent per-seller `SubOrders` with configurable global and per-shop commission rates, `Decimal` (`ROUND_HALF_UP`) payout calculations, and immutable price/tax snapshots.
- **Race-Safe Inventory Reservation:** Protects one-of-a-kind items (`stock = 1`) using PostgreSQL `SELECT ... FOR UPDATE` row locking with a 15-minute reservation TTL.
- **Dual Payment Gateways:** Integrated **Stripe Checkout** (HMAC-SHA256 replay-guarded webhooks) and **PayPal Checkout** (Verify API) with idempotent webhook event deduplication.
- **Promotions & Gift Cards:** Platform-wide and shop-scoped discount coupons (`percent` / `fixed`) plus EUR Gift Cards with atomic balance deduction and instant zero-total order settlement.

### Multi-Tier Sale Campaigns
- **Scoped `SaleCampaign`:** A single sale campaign covers one of four scopes — a single product (`product_id`), a category (`category_id`), a whole shop (`shop_id`) or the entire platform (all scopes `NULL`) — with optional `starts_at` / `ends_at` window, `is_active` pause flag and localized `name` JSONB.
- **Single Pricing Resolver:** `services/sale_service.py` computes the effective variant price once for catalog and checkout: the highest-percent matching active campaign wins, otherwise the hand-set `compare_at_price` applies; all math uses `Decimal` (`ROUND_HALF_UP`) and a `compare_at_price` below the base price is ignored.
- **Storefront Presentation:** Struck-through original prices with `-XX%` badges on catalog cards and product pages, plus an `On sale only` catalog filter (`on_sale_only` API query) that matches both active campaigns and manual compare-at prices.
- **Management & Audit:** Sellers manage shop / category / product campaigns and variant `compare_at_price` from the master cabinet; superadmins manage platform-wide campaigns, and every admin change is recorded in `AuditLog`.

### Catalog, Variants & Media Pipeline
- **Product Variants (`SKU`):** Size, color, and material variations with variant-level pricing/inventory and automatic product-level aggregation sync.
- **Automated Media Pipeline (Pillow):** Strips EXIF/GPS metadata, preserves orientation, and converts uploads into dual WebP assets (`thumb` 400px & `full` 1600px).
- **Localization & Multi-Currency Display:** Full **English (`en`)** and **German (`de`)** UI (`next-intl`) and JSONB localized product fields with fallback, plus transparent `EUR | USD` display currency switching (`Intl.NumberFormat`) settled in `EUR`.
- **Social & SEO:** Wishlist with seamless guest `localStorage` merge on sign-in, Recently Viewed items, native Web Share API, OpenGraph metadata, `Schema.org/Product` JSON-LD, dynamic `sitemap.xml` / `robots.txt`, and Light/Dark theme support.

### Seller Dashboard, Admin & EU Compliance
- **Seller Operations:** Strict sub-order state machine (`paid -> packed -> shipped -> delivered -> completed`), mandatory shipment tracking, automatic inventory restocking on cancellation, balance ledger, payout requests, and conversion analytics.
- **Superadmin Control Panel:** Commission management, seller verification, payout resolution, EU 14-day RMA return workflow, and platform-wide `AuditLog`.
- **Messaging & Invoicing:** Built-in buyer-seller chat with WebP photo attachments, Verified Purchase reviews, and localized (`EN` / `DE`) PDF invoice generation via ReportLab.
- **Security & GDPR:** Argon2 password hashing, single-use JWT Access/Refresh token rotation per device, Google & Meta OAuth2 login, password-fingerprint reset tokens, multi-device session revocation, German checkout compliance (*"Zahlungspflichtig bestellen"*), and full GDPR data export / account anonymization.

---

## Tech Stack

- **Backend:** Python 3.15, FastAPI, SQLAlchemy 2.0, Alembic, Pydantic v2, PostgreSQL 16, Pillow, ReportLab
- **Frontend:** Next.js 16 (App Router), TypeScript (`strict`), Tailwind CSS v4, `next-intl`
- **Testing & CI:** 336 automated tests — Pytest (209 tests incl. concurrency, IDOR & XSS security audits, sale-pricing rules), Vitest (127 tests), Playwright E2E — plus GitHub Actions CI and Docker Compose

---

## Screenshots

All screenshots are taken from the running application and stored in `docs/screenshots/`.

| # | Screen | Preview |
| -: | --- | --- |
| 01 | Storefront — light theme | <img src="docs/screenshots/01-storefront-light.png" width="360" alt="Storefront in light theme"> |
| 02 | Product page — dark theme | <img src="docs/screenshots/02-product-dark.png" width="360" alt="Product page in dark theme"> |
| 03 | Admin panel — promotions | <img src="docs/screenshots/03-admin-panelPromo.png" width="360" alt="Admin panel promotions tab"> |
| 04 | Admin panel — audit log | <img src="docs/screenshots/04-admin-panelAuditlog.png" width="360" alt="Admin panel audit log tab"> |
| 05 | Admin panel — shops | <img src="docs/screenshots/05-admin-panelShops.png" width="360" alt="Admin panel shops tab"> |
| 06 | REST API — Swagger docs | <img src="docs/screenshots/06-swagger-api.png" width="360" alt="Swagger API documentation"> |
| 07 | Cart | <img src="docs/screenshots/07-Shopping%20cart.png" width="360" alt="Shopping cart"> |
| 08 | Cart — discount code applied | <img src="docs/screenshots/08-Shopping%20cartdiscount.png" width="360" alt="Shopping cart with a discount code applied"> |
| 09 | My account | <img src="docs/screenshots/09-MyAccount.png" width="360" alt="My account page"> |
| 10 | My shop | <img src="docs/screenshots/10-MyShop.png" width="360" alt="Seller shop profile"> |
| 11 | Edit product | <img src="docs/screenshots/11-EditProducts.png" width="360" alt="Product editing form"> |
| 12 | My products | <img src="docs/screenshots/12-MyProducts.png" width="360" alt="Seller product list"> |
| 13 | Shop orders | <img src="docs/screenshots/13-ShopOrders.png" width="360" alt="Seller orders list"> |
| 14 | Coupons & sale campaigns | <img src="docs/screenshots/14-CeuponsandSales.png" width="360" alt="Seller coupons and sale campaigns panel"> |

---

## Quick Start (Local Development)

1. **Start PostgreSQL:**
   ```bash
   docker compose up -d db
   ```
2. **Setup & Run Backend:**
   ```bash
   python -m venv backend/.venv
   ./backend/.venv/Scripts/pip install -r backend/requirements.txt
   alembic -c backend/alembic.ini upgrade head
   ./backend/.venv/Scripts/uvicorn app.main:app --reload --app-dir backend
   ```
   API & Swagger docs will be available at `http://localhost:8000/docs`.

3. **Setup & Run Frontend:**
   ```bash
   npm --prefix frontend install
   npm --prefix frontend run dev
   ```
   Storefront will be available at `http://localhost:3000`.

For production deployment on a Linux VPS, see [`DEPLOY.md`](./DEPLOY.md) and [`docker-compose.prod.yml`](./docker-compose.prod.yml).

---

## Русское описание

Полнофункциональный мультивендорный маркетплейс и e-commerce платформа на стеке **FastAPI + PostgreSQL + Next.js (TypeScript, Tailwind CSS)**:
- **Мультивендорный чекаут и платежи:** автоматическое дробление корзины на заказы по продавцам (`SubOrders`) с индивидуальной комиссией, транзакционный резерв уникальных товаров на 15 минут (`SELECT ... FOR UPDATE`), интеграция **Stripe** и **PayPal** с идемпотентными вебхуками, промокоды и подарочные карты (`Gift Cards`).
- **Каталог и медиа:** вариации товаров (размер, цвет, материал, SKU), автоконвертация фото в WebP со срезом EXIF/GPS, мультиязычность (`EN`/`DE`), переключатель валют (`EUR | USD`), «Избранное» с автослиянием при входе, SEO и тёмная тема.
- **Распродажи и скидки:** многоуровневая система `SaleCampaign` — акция задаётся на отдельный товар, категорию, магазин или всю платформу (окно дат + пауза `is_active`), ручная зачёркнутая цена `compare_at_price` у вариантов, единый расчёт итоговой цены в каталоге и чекауте (`Decimal`), бейджи `-XX%` и зачёркнутые цены на витрине, фильтр `On Sale` и управление акциями в кабинетах мастера и админа.
- **Кабинеты и юридический контур:** управление заказами продавца с трекингом, баланс и заявки на выплату, встроенный чат с вложениями, отзывы *Verified Purchase*, генерация PDF-инвойсов, модуль возвратов (RMA), журнал аудита и полный пакет GDPR (экспорт и обезличивание данных).
- **Надёжность:** покрыто **336 автотестами** (209 Pytest + 127 Vitest + сквозные E2E-тесты Playwright), настроен CI в GitHub Actions и продакшен-сборка для VPS.
