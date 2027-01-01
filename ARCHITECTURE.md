# Handmade-Market Architecture

## Layer Principles
- `backend/app/api`: thin FastAPI routers, dependency injection, HTTP status mapping only.
- `backend/app/services`: pure business logic, transactions, Decimal money math; no `fastapi` imports.
- `backend/app/models` & `schemas`: SQLAlchemy 2.0 models and Pydantic v2 strict contracts.
- `frontend/src/components` & `app`: responsive Tailwind UI (`next-intl` en/de), zero business rules.
- `frontend/src/lib`: typed API client, pure client helpers and shared client-state hooks.

## Module Tree & Public Signatures

```text
backend/app/
  main.py              app: FastAPI (includes api.auth, api.shops, api.products, api.wishlist, api.orders, api.promotions
                       (promotions + master_coupons + master_sales + admin_promotions routers), api.master_ops, api.admin, api.chat,
                       api.reviews routers); CORS ALLOWED_ORIGINS = ["http://localhost:3000"]; StaticFiles at settings.MEDIA_URL;
                       GET /api/health -> HealthResponse
  core/config.py       Settings(BaseSettings): DATABASE_URL, JWT_SECRET_KEY, ACCESS/REFRESH_TOKEN_EXPIRE_*,
                       GOOGLE_/META_CLIENT_ID/_SECRET, MEDIA_ROOT "uploads", MEDIA_URL "/uploads", USD_PER_EUR 1.08,
                       DEFAULT_COMMISSION_RATE 10.00, RESERVATION_TTL_MINUTES 15, STRIPE_*, PAYPAL_* (PAYPAL_API_BASE
                       sandbox), FRONTEND_BASE_URL; get_settings() -> Settings (lru_cache)
  core/db.py           Base(DeclarativeBase); engine; SessionLocal; get_db() -> Generator[Session, None, None]
  core/security.py     TokenType(ACCESS | REFRESH | PASSWORD_RESET); InvalidTokenError; TokenPayload(user_id, token_type, expires_at, token_id);
                       PasswordResetPayload(user_id, expires_at, password_fingerprint); hash_password/verify_password/hash_token(sha256);
                       create_access_token/create_refresh_token/create_password_reset_token(user_id, fp, 30 min TTL)/decode_token/decode_password_reset_token; password_fingerprint(hashed)
  models/              user.py UserRole(SUPERADMIN | MASTER | BUYER), User; refresh_token.py RefreshToken
                       (unique token_hash); oauth_account.py OAuthProvider(GOOGLE | META), OAuthAccount (unique
                       provider + provider_user_id); shop.py LocalizedText, Shop (unique user_id, unique slug,
                       custom_commission_rate Numeric(5,2) nullable); device_token.py DevicePlatform, DeviceToken;
                       order.py OrderStatus, SubOrderStatus, PaymentProvider(STRIPE | PAYPAL), PlatformSettings
                       (singleton id=1, default_commission_rate), Order (unique order_number + idempotency_key, buyer
                       RESTRICT, JSONB shipping_address, coupon_code, discount_amount, gift_card_code,
                       gift_card_amount), SubOrder (order CASCADE, shop RESTRICT, Numeric commission),
                       OrderItem (JSONB snapshots), WebhookEvent (unique provider + event_id); product.py Category,
                       Product, ProductVariant (unique nullable sku, JSONB title/attributes, compare_at_price Numeric(10,2)
                       nullable, is_default, position), ProductImage; promotion.py DiscountType(percent | fixed), Coupon
                       (unique code, nullable shop_id CASCADE, discount_type, discount_value, min_order_amount, max_uses,
                       used_count, expires_at, is_active), SaleCampaign (nullable shop_id CASCADE, nullable category_id
                       CASCADE, nullable product_id CASCADE, JSONB name, discount_percent Numeric(5,2), starts_at,
                       ends_at, is_active), GiftCard
                       (unique code, initial/current_balance, currency EUR, recipient_email, expires_at, is_active);
                       wishlist.py AnalyticsEventType(VIEW_ITEM | ADD_TO_CART | SHARE), WishlistItem,
                       AnalyticsEvent; operations.py PayoutStatus(requested | paid | rejected), ReturnStatus
                       (requested | approved | rejected | refunded), Payout (shop RESTRICT, Numeric amount, status,
                       payout_method, paid_at), ReturnRequest (unique sub_order CASCADE, buyer RESTRICT,
                       refund_amount, restock_items), AuditLog (actor SET NULL, action, target_type, target_id, JSONB
                       details); chat.py MAX_CHAT_MESSAGE_LENGTH = 2000, ChatThread (unique shop_id + buyer_id, product_id
                       SET NULL, last_message_at), ChatMessage (thread CASCADE, sender CASCADE, attachment_path, is_read,
                       is_flagged); review.py MAX_REVIEW_COMMENT_LENGTH = 2000, MIN/MAX_REVIEW_RATING 1..5, Review (sub_order,
                       product, buyer, shop CASCADE; rating 1..5 check; unique sub_order_id + product_id)
  media/storage.py     StorageError (+InvalidStoragePathError); StorageService(root): ensure_root(), resolve_path (traversal
                       guard), save_bytes(data, relative) -> str, delete_file / delete_files / exists; get_storage_service() -> StorageService (lru_cache)
  media/image_processor.py ALLOWED_INPUT_FORMATS = {JPEG, PNG, WEBP}; MAX_UPLOAD_BYTES = 8 MiB; THUMB_MAX_EDGE = 400;
                       FULL_MAX_EDGE = 1600; ImageProcessingError (+3 subclasses); ProcessedImage(thumb_bytes,
                       full_bytes, width, height); process_product_image(data, *, max_bytes) -> ProcessedImage
  schemas/             auth.py: Register/Login/Refresh/Logout/OAuthLoginRequest, TokenPairResponse, UserResponse, PasswordReset(Request|ConfirmRequest|AcceptedResponse), ActiveSessionResponse;
                       shop.py: ShopUpsertRequest, ShopResponse, PublicShopResponse, DeviceToken*Request/Response;
                       product.py: CategoryCreate/Response, ProductImageResponse, ProductVariant(Response|Create|
                       Update)Request (compare_at_price > price), Product(Create|Update|Public|List|View)Response (is_unique
                       => stock <= 1; variant/product carry compare_at_price, effective_price, original_price,
                       discount_percent);
                       config.py: PublicConfigResponse; wishlist.py: WishlistProductId/LikeResponse/Response, WishlistMerge
                       (Request|Response), AnalyticsEventRequest; chat.py: ChatThreadCreateRequest(shop_slug, product_id?),
                       ChatThreadResponse, ChatThreadListResponse(total_unread), ChatMessageCreateRequest(body),
                       ChatMessageResponse(attachment_url, is_read, is_flagged), ChatMessageListResponse;
                       review.py: ReviewCreateRequest(product_id, rating 1..5, comment), ReviewResponse(author_label),
                       ProductReviewsResponse(product_slug, reviews, average_rating, reviews_count);
                       order.py: CheckoutItemInput(variant_id,
                       quantity >= 1), ShippingAddressInput(full_name, street, city, postal_code, country_code ISO-2
                       upper, phone?), CheckoutCreateRequest(items min 1, address, payment_provider, idempotency_key
                       8..128, locale, coupon_code?, gift_card_code?; codes strip 3..32), OrderItemResponse,
                       SubOrderResponse(shop_name, shop_slug, Decimal sums,
                       tracking, items), OrderResponse(order_number, status, currency, total_amount, coupon_code,
                       discount_amount, gift_card_code, gift_card_amount, reserved_until, paid_at, sub_orders),
                       CheckoutResponse(order, checkout_url);
                       operations.py: SubOrderStatusUpdateRequest(status, tracking_carrier?, tracking_number?),
                       MasterSubOrderResponse(order_number, sums, tracking, timestamps, shipping_address, items),
                       PayoutCreateRequest(amount > 0), PayoutResponse, MasterFinanceSummaryResponse,
                       ProductAnalyticsRow, MasterAnalyticsResponse; ReturnCreateRequest(reason 3..64, comment),
                       ReturnRequestResponse, ReturnResolveRequest(action refund|reject, restock_items),
                       PlatformSettingsResponse, PlatformSettingsUpdateRequest(default_commission_rate 0..100),
                       AdminShopResponse, AdminShopUpdateRequest(is_verified?, custom_commission_rate?,
                       clear_custom_commission), PayoutResolveRequest(action pay|reject, reference?, note?),
                       AuditLogResponse;
                       promotion.py: CouponCreateRequest(code, discount_type DiscountType, discount_value > 0,
                       min_order_amount >= 0, max_uses?, expires_at?; percent <= 100), CouponResponse,
                       SaleCampaignCreateRequest(name, discount_percent 0..100, starts_at?, ends_at?, is_active,
                       category_id?, product_id?), AdminSaleCampaignCreateRequest (+shop_id?), SaleCampaignUpdateRequest(
                       name?, discount_percent?, starts_at?, ends_at?, is_active?, category_id?, clear_window),
                       AdminSaleCampaignUpdateRequest (+shop_id?), SaleCampaignResponse(product_id),
                       GiftCardCreateRequest(code, initial_balance > 0, recipient_email?, expires_at?),
                       GiftCardResponse, PromotionPreviewRequest(items min 1, coupon_code?, gift_card_code?),
                       PromotionPreviewResponse(raw_total, discount_amount, gift_card_amount, final_total, codes)
  services/auth_service.py  AuthError (+9 subclasses); TokenPair(access_token, refresh_token, expires_in); register_user(session, *, email, password,
                       gdpr_accepted, marketing_opt_in=False) -> User; authenticate_user(session, *, email, password) -> User; issue_token_pair /
                       rotate_refresh_token(session, [refresh_token,] user, *, device_info=None) / get_or_create_oauth_user(...) -> TokenPair; revoke_refresh_token(session, token) -> bool;
                       request_password_reset(session, email) -> str | None; confirm_password_reset(session, token, new_password) -> User; list_active_sessions(session, user); revoke_session_by_id / revoke_all_user_sessions(session, user, [session_id]) -> bool | int
  services/oauth_service.py OAuthError (+3 subclasses); OAuthUserInfo(provider, provider_user_id, email, email_verified); OAuthProviderClient(Protocol):
                       name, fetch_user(*, code, redirect_uri); build_oauth_provider(provider) -> OAuthProviderClient; GoogleOAuthProvider / MetaOAuthProvider
  services/shop_service.py  ShopError (+4 subclasses); SHOP_OWNER_ROLES, LOCALE_FALLBACK_ORDER; upsert_my_shop(session, user, *, slug, name, bio=None,
                       legal_name=None, legal_address=None, vat_id=None, return_policy=None) -> Shop; get_my_shop(session, user); get_public_shop_by_slug
                       (session, slug); resolve_localized_text(value) -> str; upsert_device_token / delete_device_token(session, user, *, platform=None,
                       token) -> DeviceToken | bool
  services/product_service.py ProductError (+11 subclasses); PRODUCT_MANAGER_ROLES, MAX_BATCH_IDS = 20, MAX_PRODUCT_IMAGES = 8, SEARCH_LOCALES;
                       ProductCard(product, shop_slug, shop_name, images, variants); list_categories(session); create_category(session, slug, name);
                       list_public_products(session, *, category_slug=None, shop_slug=None, search=None, in_stock_only=False, on_sale_only=False, limit=20, offset=0) ->
                       tuple[list[ProductCard], int]; get_public_product_by_slug(session, slug) -> ProductCard; get_products_by_ids(session, ids) ->
                       list[ProductCard]; increment_product_views(session, slug) -> int; build_product_cards(session, rows); list_master_products(session, user);
                       create_master_product / update_master_product(session, user, [product_id,] data) -> ProductCard; delete_master_product /
                       add_product_image / delete_product_image(session, user, product_id, [image_id | raw_bytes,] storage)
  services/variant_service.py VariantNotFoundError | VariantSkuAlreadyTakenError (ProductError); DEFAULT_VARIANT_TITLE; build_default_variant(product),
                       load_variants(session, ids); sync_product_from_variants(session, product_id) -> Product (stock=sum, price=min);
                       create/update/delete_product_variant(session, user, product_id, ...) (>= 1 variant kept); apply_product_update_to_variants(session,
                       product, *, price, stock)
  services/wishlist_service.py WishlistError (+UnknownAnalyticsEventTypeError); MAX_WISHLIST_MERGE_IDS = 50; toggle_wishlist_item(session, user, product_id) ->
                       tuple[bool, int] (liked, likes_count); list_user_wishlist(session, user) -> tuple[list[ProductCard], list[int]];
                       merge_guest_wishlist(session, user, product_ids) -> list[int]; record_analytics_event(session, product_id, event_type) -> AnalyticsEvent
  services/chat_service.py ChatError (+OwnShopChatError 403, ChatThreadNotFoundError 404, ChatMessageNotFoundError 404, EmptyMessageError 422,
                       MessageTooLongError 422, ChatAttachmentRejectedError 422); CHAT_ATTACHMENT_DIR = "chat"; ChatThreadView(thread, shop_slug, shop_name,
                       buyer_email, counterpart_name, last_message_preview, last_message_has_attachment, unread_count); ChatInbox(threads, total_unread);
                       open_or_get_thread(session, buyer, *, shop_slug, product_id=None) -> ChatThread; get_thread_view(session, user, thread_id) -> ChatThreadView;
                       list_user_threads(session, user) -> ChatInbox; list_thread_messages(session, user, thread_id) -> list[ChatMessage] (marks incoming read);
                       send_thread_message(session, user, thread_id, *, body="", attachment_bytes=None, storage=None) -> ChatMessage (WebP -> chat/{thread_id}/
                       {uuid}.webp); flag_message(session, user, message_id) -> ChatMessage
  services/review_service.py ReviewError (+ReviewSubOrderNotFound 404, ReviewNotAllowed 409, ReviewProductNotInOrder 422,
                       ReviewAlreadyExists 409, InvalidRating 422); REVIEWABLE_SUB_ORDER_STATUSES = {delivered, completed};
                       ReviewView(review, author_label); ProductReviews(reviews, average_rating, reviews_count);
                       create_verified_review(session, buyer, *, sub_order_id, product_id, rating, comment="") -> Review;
                       list_product_reviews(session, slug) -> ProductReviews (average quantized 0.1); mask_email(email) -> str
  services/invoice_service.py InvoiceError (+InvoiceNotFoundError 404, InvoiceNotAvailableError 409); UNAVAILABLE_ORDER_STATUSES;
                       MAX_ITEM_TITLE_LENGTH = 160 (item row text clamp against reportlab LayoutError);
                       LABELS en/de; SellerSection(shop, items); build_order_invoice_pdf(session, requester, order_id) ->
                       tuple[str, bytes] (reportlab, INV-{order_number}, VAT-inclusive EUR totals, buyer or superadmin only)
  services/email_service.py EmailTemplate(ORDER_CONFIRMED | ORDER_SHIPPED); TEMPLATES en/de; EmailMessage(to, subject, body, locale, template); EmailOutbox(send/clear/messages); build_order_confirmation_email / build_order_shipped_email
  services/gdpr_service.py ANONYMIZED_EMAIL_TEMPLATE, ANONYMIZED_SHIPPING_ADDRESS; export_user_gdpr_data(session, user) -> dict[str, object]
                       (profile, oauth_accounts, shop, orders with items, reviews, own chat_messages); anonymize_user_account(session, user) -> User (keeps Order financials)

  services/promotion_service.py PromotionError (+InvalidCouponError, InvalidGiftCardError, PromotionCodeAlreadyExistsError);
                       MONEY_PLACES, PERCENT; PromotionPreview (raw_totals...); AppliedPromotions(PromotionPreview +
                       shop_discounts); preview_promotions(session, *, items, coupon_code=None, gift_card_code=None) ->
                       PromotionPreview (no locks, effective prices via sale_service); apply_promotions_on_checkout(session, *,
                       shop_subtotals, coupon_code=None, gift_card_code=None) -> AppliedPromotions (FOR UPDATE on coupon/gift
                       card, used_count += 1, balance -= amount, no commit); create_platform_coupon / create_master_coupon /
                       create_gift_card(session, [admin | user], *, code, ...) -> Coupon | GiftCard (codes upper-cased,
                       superadmin actions -> AuditLog); list_platform_coupons / list_master_coupons(session, [user]) /
                       list_gift_cards(session)
  services/sale_service.py     SaleCampaignError (+SaleCampaignNotFoundError 404, InvalidSaleCampaignError 400,
                       SaleCampaignProductNotFoundError 404); MONEY_PLACES, PERCENT; VariantPricing(effective_price,
                       original_price, discount_percent); list_active_sale_campaigns(session, *, now=None);
                       find_best_sale_campaign(campaigns, *, shop_id, category_id, product_id=None, now=None) (highest percent
                       wins); resolve_variant_pricing(variant, *, shop_id, category_id, campaigns) -> VariantPricing (campaign
                       beats compare_at_price; product scope taken from variant.product_id); on_sale_product_condition(session,
                       *, now=None) -> ColumnElement (shop | category | product scope); list_master_sale_campaigns(session,
                       user) / list_all_sale_campaigns(session); create_master_sale_campaign / create_admin_sale_campaign(
                       session, [user | admin], *, discount_percent, category_id?/product_id?/shop_id?) -> SaleCampaign
                       (product_id must exist and belong to the master's shop); update_master_sale_campaign /
                       update_admin_sale_campaign(session, [user | admin], campaign_id, *, name?, discount_percent?, starts_at?,
                       ends_at?, is_active?, category_id?, clear_window=False) -> SaleCampaign (admin mutations -> AuditLog
                       sale_campaign.created/updated)
  services/order_service.py OrderError (+7 subclasses); get_effective_commission_rate(session, shop=None) -> Decimal; create_checkout_order(session,
                       buyer, *, items, shipping_address, payment_provider, idempotency_key, locale="en", coupon_code=None,
                       gift_card_code=None) -> Order (idempotent replay, FOR UPDATE by
                       variant id asc, applies promotions, effective sale price per line, coupon share lowers SubOrder
                       subtotal, SubOrders per shop_id, Decimal commission, reserves stock);
                       release_expired_reservations(session, now=None) -> int;
                       mark_order_paid(session, order_id, *, payment_session_id=None); list_buyer_orders(session, buyer); get_buyer_order(session, buyer, order_id)
  services/master_ops_service.py MasterOpsError (+SubOrderNotFound, InvalidSubOrderTransition, TrackingRequired, InsufficientBalance); TRANSITIONS;
                       MasterSubOrderView(sub_order, order_number, shipping_address, items); MasterFinanceSummary; ProductAnalytics; MasterAnalytics;
                       list_master_sub_orders(session, user); transition_sub_order_status(session, user, sub_order_id, *, new_status,
                       tracking_carrier=None, tracking_number=None) -> MasterSubOrderView (paid->packed->shipped->delivered->completed, cancel restocks);
                       get_master_finance_summary(session, user); request_master_payout(session, user, *, amount, payout_method="paypal", note=None) ->
                       Payout (shop row lock); get_master_analytics(session, user)
  services/admin_service.py AdminOpsError (+6 subclasses); RETURN_WINDOW = 14 days; request_sub_order_return(session, buyer, sub_order_id, *, reason,
                       comment="") -> ReturnRequest; get_platform_settings(session); update_platform_settings(session, admin, rate); list_admin_shops(session);
                       update_admin_shop(session, admin, shop_id, *, is_verified=None, custom_commission_rate=None, clear_custom_commission=False) -> Shop;
                       list_admin_payouts(session); resolve_payout(session, admin, payout_id, *, action pay|reject, reference=None, note=None) -> Payout;
                       list_admin_returns(session); resolve_return_request(session, admin, return_id, *, action refund|reject, restock_items=False) -> ReturnRequest (restock); list_audit_logs(session, limit=50); mutations write AuditLog
  services/payment_service.py PaymentError (+3 subclasses); PaymentCheckoutSession(provider, session_id, checkout_url); ParsedWebhookEvent(provider,
                       event_id, event_type, order_id, payment_session_id, is_paid); PaymentGateway(Protocol): provider, create_checkout_session(*, order),
                       parse_webhook(*, payload, headers); StripeGateway(secret_key, webhook_secret, frontend_base_url, http_client=None) (HMAC-SHA256,
                       300 s replay guard); PayPalGateway(client_id, client_secret, webhook_id, api_base, frontend_base_url, http_client=None) (CAPTURE +
                       Verify API); build_payment_gateway(provider) -> PaymentGateway; process_payment_webhook(session, event) -> "processed" | "duplicate" | "ignored"
  api/auth.py          router /api/auth; get_current_user(session, credentials) -> User; get_oauth_provider(provider) (404 / 503); POST /register (201), /login, /refresh,
                       /logout (204), /oauth/{provider}, /password-reset/request (200, no enumeration) | /confirm (204 | 400), /sessions/revoke-all (204), /me/anonymize (204);
                       GET /me -> UserResponse, /sessions -> list[ActiveSessionResponse], /me/export -> GDPR JSON (attachment); DELETE /sessions/{session_id} (204 | 404)
  api/shops.py         routers /api/shops + /api/devices; GET|PUT /api/shops/me -> ShopResponse (403 buyer, 404 not created, 409 slug taken);
                       GET /api/shops/{slug} -> PublicShopResponse; POST /api/devices/token (201, 409) -> DeviceTokenResponse; DELETE -> 204
  api/serializers.py   media_url(path), image_response(image), variant_response(variant, pricing=None), card_to_public(card,
                       campaigns=()) (product sale info = cheapest variant), cards_to_public(session, cards)
  api/products.py      routers /api/categories + /api/products + /api/config + /api/master/products; ERROR_RESPONSES;
                       GET|POST /api/categories (POST superadmin only, 201); GET /api/config/public -> PublicConfigResponse;
                       GET /api/products?category_slug&shop_slug&search&in_stock_only&on_sale_only&limit&offset;
                       GET /api/products/by-ids?ids=;
                       GET /api/products/{slug}; POST /api/products/{slug}/view; master: GET|POST /api/master/products;
                       PUT|DELETE /{product_id}; POST /images (multipart `file`, 201); DELETE /images/{image_id} (204); POST /variants (201);
                       PUT|DELETE /variants/{variant_id} (204)
  api/wishlist.py      routers /api/products (likes) + /api/wishlist + /api/analytics; POST /api/products/{product_id}/like ->
                       WishlistLikeResponse (401, 404 draft/unknown); GET /api/wishlist -> WishlistResponse; POST /api/wishlist/merge;
                       POST /api/analytics/events (public, 204)
  api/orders.py        router /api; get_payment_gateway_factory() -> GatewayFactory; WebhookRequest(body, headers);
                       read_webhook_request(request); order_responses(session, orders) -> list[OrderResponse]; POST /api/checkout (201,
                       503 provider, 502 gateway, 4xx order/promotion errors; total_amount 0.00 -> mark_order_paid immediately,
                       checkout_url = FRONTEND_BASE_URL/{locale}/orders without any gateway call) -> CheckoutResponse;
                       GET /api/orders/my, GET /api/orders/{order_id}
                       (404 foreign, 401 guest); POST /api/orders/sub-orders/{sub_order_id}/return (201) -> ReturnRequestResponse;
                       POST /api/webhooks/stripe | /api/webhooks/paypal (raw body, 400 bad signature, 200 {status})
  api/promotions.py    routers /api/promotions + /api/master/coupons + /api/master/sales + /api/admin (admin_promotions_router,
                       superadmin gate); PROMOTION_ERROR_RESPONSES (404 sale campaign/product, 400 invalid coupon/gift card/
                       campaign, 409 code taken), SALE_ROUTE_ERRORS, MASTER_PROMOTION_ERROR_RESPONSES (+403 role, 404 shop);
                       POST /api/promotions/preview -> PromotionPreviewResponse (public); GET|POST /api/master/coupons (201)
                       -> CouponResponse; GET|POST /api/master/sales (201), PATCH /api/master/sales/{campaign_id} ->
                       SaleCampaignResponse; GET|POST /api/admin/coupons (201); GET|POST /api/admin/gift-cards (201) ->
                       GiftCardResponse; GET|POST /api/admin/sales (201), PATCH /api/admin/sales/{campaign_id} ->
                       SaleCampaignResponse (sale routes delegate to sale_service)
  api/master_ops.py    router /api/master; MASTER_OPS_ERROR_RESPONSES (403 role, 404 shop/sub-order, 409 transition/balance, 422 tracking);
                       GET /api/master/orders -> list[MasterSubOrderResponse]; PATCH /api/master/orders/{sub_order_id}/status;
                       GET /api/master/finance -> MasterFinanceSummaryResponse; POST /api/master/payouts (201) -> PayoutResponse;
                       GET /api/master/analytics -> MasterAnalyticsResponse
  api/admin.py         router /api/admin (get_superadmin gate -> 403 unless superadmin); ADMIN_ERROR_RESPONSES; GET|PATCH /settings;
                       GET /shops, PATCH /shops/{shop_id} -> AdminShopResponse; GET /payouts, PATCH /payouts/{payout_id} -> PayoutResponse; GET /returns, PATCH /returns/{return_id} -> ReturnRequestResponse; GET /audit-logs?limit=50 -> list[AuditLogResponse]
  api/chat.py          router /api/chats; CHAT_ERROR_RESPONSES (403 own shop, 404 shop/product/thread/message, 422 empty/too long/attachment);
                       POST /threads (201) -> ChatThreadResponse; GET /threads -> ChatThreadListResponse(total_unread);
                       GET /threads/{thread_id}/messages -> ChatMessageListResponse (autoreads); POST /threads/{thread_id}/messages (json body, 201);
                       POST /threads/{thread_id}/attachments (multipart `file`, 201) -> ChatMessageResponse;
                       POST /messages/{message_id}/flag -> ChatMessageResponse
  api/reviews.py       router /api; REVIEW_ERROR_RESPONSES (404 sub-order/product, 409 state/duplicate, 422 product/rating);
                       INVOICE_ERROR_RESPONSES (404 foreign, 409 unpaid); POST /api/orders/sub-orders/{sub_order_id}/reviews (201);
                       GET /api/products/{slug}/reviews -> ProductReviewsResponse; GET /api/orders/{order_id}/invoice.pdf (attachment)

frontend/
  package.json         scripts: dev, build, start, test (`vitest run`), typecheck (`next typegen && tsc --noEmit`), e2e (`playwright test`);
                       pinned next 16.5.3, next-intl 4.17.5, react 19.3.1, tailwindcss 4.3.5, vitest 5.1.2, @playwright/test 1.56.1;
                       messages/en.json reference bundle (de.json mirrors keys); vitest.config.mts alias `@` -> `src`, environment
                       `node`, includes `src/**/*.test.ts(x)` (so `e2e/` stays out of vitest)
  playwright.config.ts testDir `./e2e`, timeout 60_000, fullyParallel false, workers 1, baseURL http://localhost:3000 (backend CORS
                       allow-list); webServer: uvicorn `--host 127.0.0.1 --port 8000` from cwd `../backend` (probed via `/api/health`) plus
                       `npm run dev -- --port 3000` (probed via `http://127.0.0.1:3000/en`), reuseExistingServer true
  e2e/marketplace-flow.spec.ts  one browser flow with a timestamp suffix: seeds platform 100% coupon + master shop/product through the API
                       (role promotion via `psql` in the `handmade-market-db` container), theme/language switchers, UI registration, catalog
                       search, cart coupon, zero-total checkout, `/orders` invoice PDF download check
frontend/src/
  proxy.ts             default createMiddleware(routing); matcher skips /api, /_next, /_vercel, dotted paths
  i18n/routing.ts      routing: locales `['en','de']`, defaultLocale `'en'`; request.ts: getRequestConfig -> {locale, messages} from
                       `messages/<locale>.json`; navigation.ts: locale-aware Link, redirect, usePathname, useRouter, getPathname
  types/next-intl.d.ts AppConfig augmentation: Locale from routing, Messages from messages/en.json
  lib/api.ts           DEFAULT_API_URL = 'http://localhost:8000'; HealthResponse(status); getApiBaseUrl() -> string; fetchHealth(signal?) ->
                       Promise<HealthResponse>
  lib/seo.ts           DEFAULT_SITE_URL = 'http://localhost:3000'; getSiteUrl() -> string (NEXT_PUBLIC_SITE_URL, trailing slashes trimmed)
  lib/auth.ts          TokenPair, AuthUser, ShopProfile, ShopUpsertInput, StoredTokens; AuthApiError(status, detail); readStoredTokens(),
                       storeTokens(pair), clearStoredTokens(), subscribeToAuthState(listener) -> unsubscribe; canManageShop(user), getDeviceInfo();
                       registerAccount(input), loginWithPassword(input), loginWithOAuth(provider, input), refreshTokenPair(refresh_token),
                       logoutSession(), authorizedFetch(path, init?) (401 -> refresh + retry), fetchCurrentUser(), fetchMyShop(), saveMyShop(input),
                       toAuthApiError(response), getOAuthProviderSettings(provider), buildOAuthAuthorizeUrl(provider, redirectUri)
  lib/currency.ts      DisplayCurrency = 'EUR' | 'USD', CurrencyRates, DEFAULT_RATES (USD 1.08), CURRENCY_STORAGE_KEY; normalizeCurrency(value),
                       readStoredCurrency(), storeCurrency(currency), subscribeToCurrency(listener) -> unsubscribe, parseCurrencyRates(payload),
                       fetchCurrencyRates(signal?) -> CurrencyRates, convertEurAmount(amount, currency, rates), formatMoneyAmount(amount,
                       currency, locale), formatDisplayPrice(eurAmount, currency, rates, locale) -> string; use-currency.ts useCurrency() -> {currency, rates, setCurrency}
  lib/theme.ts         ThemeMode('light'|'dark'), THEMES, THEME_STORAGE_KEY, THEME_CHANGED_EVENT, THEME_INIT_SCRIPT (inline <head> script);
                       normalizeTheme(value), readStoredTheme(), applyTheme(theme) (toggles .dark on documentElement), storeTheme(theme),
                       toggleTheme(theme), subscribeToTheme(listener) -> unsubscribe; use-theme.ts useTheme() -> {theme, setTheme, toggle}
  lib/variants.ts      ProductVariantInput (compare_at_price?); createProductVariant(productId, input) -> ProductVariant, updateProductVariant(productId, variantId,
                       input), deleteProductVariant(productId, variantId)
  lib/products.ts      Product, ProductVariant (effective_price, original_price, discount_percent), Category, ProductImage, ProductFilters (onSaleOnly ->
                       on_sale_only), MasterProductInput, ProductApiError; isProductVariant(value); pickLocalized(record, locale) -> string (locale -> en ->
                       de -> first); resolveMediaUrl(url) -> string; formatPrice(price, locale) -> string (Intl EUR); toProductApiError(response);
                       normalizeProductIds(ids) -> number[]; fetchCategories(), fetchProducts(filters), fetchProductBySlug(slug) -> Product | null,
                       fetchProductsByIds(ids), recordProductView(slug), toggleProductLike(productId), fetchWishlist(), mergeGuestWishlist(productIds),
                       fetchMasterProducts(), createMasterProduct(input), updateMasterProduct(productId, input), deleteMasterProduct(productId),
                       uploadProductImage(productId, file), deleteProductImage(productId, imageId)
  lib/client-lists.ts  WISHLIST_STORAGE_KEY, RECENTLY_VIEWED_STORAGE_KEY, MAX_RECENTLY_VIEWED = 12, MAX_GUEST_WISHLIST = 50; readGuestWishlistIds,
                       toggleGuestWishlistId, clearGuestWishlist, readRecentlyViewedIds, recordRecentlyViewedId, subscribeToClientLists, syncGuestWishlistWithAccount
  lib/analytics.ts     AnalyticsEventType = 'view_item' | 'add_to_cart' | 'share'; canLoadExternalTrackers() -> boolean (GDPR consent gate);
                       trackAnalyticsEvent(productId, eventType) -> Promise<void>
  lib/use-auth-session.ts useAuthSession() -> {user: AuthUser | null, status: 'loading'|'guest'|'authenticated', reload()}; useWishlist() ->
                       {ids, mode, toggle(productId)}; useCart() -> {items, itemCount, ready, add, updateQuantity, remove, clear}
  lib/cart.ts / lib/order-parsers.ts  CART_STORAGE_KEY, CART_CHANGED_EVENT, OrderApiError(status, detail), CartItem, CartLine, GroupedCart, Order
                       (coupon_code, discount_amount, gift_card_code, gift_card_amount nullable), SubOrder, CheckoutResult;
                       CheckoutSubmitInput(items, shippingAddress, paymentProvider, idempotencyKey, locale, couponCode?, giftCardCode?);
                       subscribeToCart, readCartItems, addToCart, updateCartQuantity, removeFromCart, clearCart, toCents,
                       centsToAmount, buildCartLines, groupCartItemsByShop, createIdempotencyKey, submitCheckout(input), fetchMyOrders();
                       parseOrder / parseSubOrder / parseOrderItem / parseCheckoutResult
  lib/master-ops.ts    MasterSubOrder, MasterPayout, MasterFinanceSummary, MasterAnalytics, MASTER_STATUS_ACTIONS, MasterOpsApiError; fetchMasterOrders(),
                       updateMasterOrderStatus(id, input), fetchMasterFinance(), requestMasterPayout(input), fetchMasterAnalytics()
  lib/admin-ops.ts     AdminShop, PlatformSettings, ReturnRequest, AuditLogEntry, canRequestReturn(status), AdminOpsApiError; requestSubOrderReturn(id, input),
                       fetchAdminSettings/Shops/Payouts/Returns/AuditLogs, updateAdminSettings(rate), updateAdminShop(id, input), resolveAdminPayout(id, input),
                       resolveAdminReturn(id, input)
  lib/promotions.ts    DiscountType('percent'|'fixed'), PromotionPreviewItem, PromotionPreviewInput, PromotionPreview, Coupon, CouponCreateInput,
                       CouponFormDraft, GiftCard, GiftCardCreateInput, PromotionApiError(status, detail); normalizePromotionCode,
                       buildCouponCreateInput(draft) (blank optional fields -> '0.00'/null), parsePromotionPreview, parseCoupon, parseGiftCard,
                       previewPromotions(input) (POST /api/promotions/preview), fetchMasterCoupons(), createMasterCoupon(input),
                       fetchAdminCoupons(), createAdminCoupon(input), fetchAdminGiftCards(), createAdminGiftCard(input)
  lib/sales.ts         SaleCampaign(product_id), SaleCampaignCreateInput(productId), SaleCampaignUpdateInput, SaleCampaignFormDraft(productId),
                       SaleApiError(status, detail); parseSaleCampaign(value), formatPercentValue(value),
                       buildSaleCampaignCreateInput(draft) (null when the draft is invalid, productId -> product_id),
                       fetchMasterSales(), createMasterSale(input), updateMasterSale(id, input), fetchAdminSales(), createAdminSale(input),
                       updateAdminSale(id, input) (PATCH bodies carry changed fields only; clearWindow -> clear_window)
  lib/chat.ts          ChatThread, ChatInbox, ChatMessage, OpenThreadInput, ChatApiError(status, detail); CHAT_POLL_INTERVAL_MS 8000,
                       CHAT_UNREAD_POLL_INTERVAL_MS 30000, MAX_CHAT_MESSAGE_LENGTH 2000; openOrGetThread(input), fetchChatThreads(), fetchThreadMessages(id),
                       sendThreadMessage(id, body), uploadThreadAttachment(id, file), flagChatMessage(id)
  lib/reviews-account.ts ProductReview, ProductReviews, ReviewInput, ActiveSession, ReviewsAccountApiError(status, detail); canReviewSubOrder(status),
                       canDownloadInvoice(orderStatus, paidAt), createVerifiedReview(subOrderId, input), fetchProductReviews(slug), downloadOrderInvoicePdf(orderId),
                       requestPasswordReset(email), confirmPasswordReset(token, newPassword), fetchActiveSessions(), revokeSessionById(id), revokeAllSessions(),
                       downloadGdprExportJson(), anonymizeMyAccount() (revoke-all/anonymize also clear stored tokens)
  components/header.tsx Header() (theme Light|Dark switcher, currency switcher, unread badge, /messages, /account links); cookie-banner.tsx CookieBanner(); api-status.tsx ApiStatus();
                       auth/login-form.tsx LoginForm() (+/reset-password); register-form.tsx RegisterForm(); auth/reset-password-form.tsx ResetPasswordForm()
  components/catalog/catalog-view.tsx CatalogView() (on_sale=1 filter); product-card.tsx ProductCard({product}); discount-price.tsx DiscountPrice({price,
                       originalPrice?, discountPercent?, size: 'sm' | 'lg'}) (-XX% badge + struck-through price); like-button.tsx LikeButton({productId, likesCount, variant})
  components/product/product-gallery.tsx ProductGallery({images, title}); ProductViewTracker({productId, slug}); RecentlyViewed({excludeProductId});
                       product-share.tsx ProductShare({productId, title, imageUrl}); product-purchase-panel.tsx ProductPurchasePanel({product});
                       product-reviews.tsx ProductReviews({slug}); contact-maker-button.tsx ContactMakerButton({product})
  components/cart/cart-view.tsx CartView(); cart/checkout-form.tsx CheckoutForm({lines, couponCode?, giftCardCode?, onCheckoutStarted});
                       cart/promotion-codes-panel.tsx PromotionCodesPanel({lines, onAppliedChange}) + AppliedPromoCodes (preview recalculated on
                       cart change); orders/orders-view.tsx OrdersView();
                       orders/invoice-button.tsx InvoiceButton({orderId}); orders/review-form.tsx ReviewForm({subOrderId, products, onSubmitted, onCancel});
                       orders/return-request-form.tsx ReturnRequestForm({...}); wishlist/wishlist-view.tsx WishlistView()
  components/chat/     chat-view.tsx ChatView() (8 s poll, ?thread= deep link); chat-thread-list.tsx ChatThreadList; chat-message-feed.tsx ChatMessageFeed;
                       chat-composer.tsx ChatComposer
  components/account/  account-view.tsx AccountView(); account-sessions-panel.tsx AccountSessionsPanel(); account-data-panel.tsx AccountDataPanel({onAnonymized})
  components/master/shop-profile-form.tsx ShopProfileForm(); master-products-manager.tsx MasterProductsManager(); master-product-form.tsx MasterProductForm;
                       master-product-images.tsx MasterProductImages; master-product-variants.tsx MasterProductVariants; master-ops-cabinet.tsx MasterOpsCabinet
                       (tabs orders | finance | analytics | coupons); master-orders-panel.tsx MasterOrdersPanel(); master-finance-panel.tsx MasterFinancePanel();
                       master-analytics-panel.tsx MasterAnalyticsPanel(); master-coupons-panel.tsx MasterCouponsPanel()
  components/admin/admin-panel.tsx AdminPanel (tabs settings | shops | payouts | returns | promotions | audit); admin-settings-panel.tsx AdminSettingsPanel();
                       admin-shops-panel.tsx AdminShopsPanel(); admin-payouts-panel.tsx AdminPayoutsPanel(); admin-returns-panel.tsx AdminReturnsPanel();
                       admin-promotions-panel.tsx AdminPromotionsPanel() (platform coupons + gift cards, local GiftCardForm/GiftCardList);
                       admin-audit-panel.tsx AdminAuditPanel()
  components/promotions/ coupon-create-form.tsx CouponCreateForm({namespace: PromotionsNamespace ('MasterOps'|'Admin'), createCoupon, onCreated});
                       coupon-list.tsx CouponList({namespace, coupons}); sale-campaigns-panel.tsx SaleCampaignsPanel({namespace, fetchCampaigns,
                       fetchProducts, createCampaign, updateCampaign}) (create form + list with active toggle, categories via
                       fetchCategories, optional single-product scope via fetchProducts)
  app/[locale]/layout.tsx LocaleLayout (THEME_INIT_SCRIPT in <head>, suppressHydrationWarning on <html>), generateStaticParams(), generateMetadata(); page.tsx HomePage; products/[slug]/page.tsx ProductPage (OG, JSON-LD);
                       wishlist|cart|orders|messages|account|login|register|reset-password page.tsx (WishlistPage, CartPage, OrdersPage, MessagesPage,
                       AccountPage, LoginPage, RegisterPage, ResetPasswordPage); globals.css Tailwind v4 entry (@custom-variant dark, color-scheme + surface base rules)
  app/[locale]/master/shop/page.tsx MasterShopPage; master/products/page.tsx MasterProductsPage; master/orders/page.tsx MasterOrdersPage; admin/page.tsx AdminPage
  app/sitemap.ts       sitemap() (locale roots + published products, empty list on API failure); app/robots.ts robots() (disallow /*/admin, /*/master, /*/cart, /*/orders, /*/messages, /*/account)
```

Migrations: `backend/alembic/` (env.py: URL from settings, metadata `app.core.db.Base`, `app.models` imported for autogenerate); run from `backend/`: `alembic upgrade head`. Local infra: `docker-compose.yml` service `db` (postgres:16, 5432, db `handmade_market`, user/password `app`, volume `pgdata`). Prod infra: `docker-compose.prod.yml` (db + backend + frontend, healthchecks, `restart: unless-stopped`, `backend` runs `alembic upgrade head` then uvicorn), `backend/Dockerfile` (python:3.15-slim), `frontend/Dockerfile` (node:22-alpine, `next start`), `.env.example`, `DEPLOY.md` (VPS + nginx guide).
CI: `.github/workflows/ci.yml` — backend job (postgres:16 service, `pip install -r backend/requirements.txt`, `alembic upgrade head`, `pytest`) + frontend job (node 22, `npm ci`, `typecheck`, `vitest run`).

