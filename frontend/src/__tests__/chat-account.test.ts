import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {DEFAULT_API_URL} from '@/lib/api';
import {readStoredTokens, storeTokens} from '@/lib/auth';
import {
  ChatApiError,
  fetchChatThreads,
  fetchThreadMessages,
  flagChatMessage,
  openOrGetThread,
  sendThreadMessage,
  uploadThreadAttachment
} from '@/lib/chat';
import {
  anonymizeMyAccount,
  canDownloadInvoice,
  canReviewSubOrder,
  confirmPasswordReset,
  createVerifiedReview,
  downloadGdprExportJson,
  downloadOrderInvoicePdf,
  fetchActiveSessions,
  fetchProductReviews,
  requestPasswordReset,
  revokeAllSessions,
  revokeSessionById
} from '@/lib/reviews-account';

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

function installFakeWindow(): Storage {
  const localStorage = createMemoryStorage();
  const events = new EventTarget();
  vi.stubGlobal('window', {
    localStorage,
    dispatchEvent: (event: Event) => events.dispatchEvent(event),
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
      events.addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
      events.removeEventListener(type, listener)
  });
  return localStorage;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {status});
}

function signedInWindow(): void {
  installFakeWindow();
  storeTokens({access_token: 'access-1', refresh_token: 'refresh-1'});
}

function threadPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 7,
    shop_id: 2,
    shop_slug: 'clay-studio',
    shop_name: 'Clay Studio',
    buyer_id: 5,
    buyer_email: 'buyer@example.test',
    counterpart_name: 'Clay Studio',
    product_id: 11,
    last_message_preview: 'Hello',
    last_message_has_attachment: false,
    last_message_at: '2026-01-01T10:00:00Z',
    unread_count: 2,
    created_at: '2026-01-01T09:00:00Z',
    ...overrides
  };
}

function messagePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 31,
    thread_id: 7,
    sender_id: 5,
    body: 'Hi there',
    attachment_url: null,
    is_read: false,
    is_flagged: false,
    created_at: '2026-01-01T10:05:00Z',
    ...overrides
  };
}

function readMessages(locale: 'en' | 'de'): Record<string, Record<string, string>> {
  const path = fileURLToPath(new URL(`../../messages/${locale}.json`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, string>>;
}

describe('chat and account locale messages', () => {
  const newNamespaces = ['Chat', 'Reviews', 'Account', 'ResetPassword'];

  it('keeps every new namespace identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    for (const namespace of newNamespaces) {
      expect(Object.keys(de[namespace]).sort(), namespace).toEqual(
        Object.keys(en[namespace]).sort()
      );
    }
  });

  it('defines the keys used by the new screens', () => {
    const requiredKeys: Record<string, string[]> = {
      Header: ['messages', 'account', 'messagesUnread'],
      Login: ['forgotPassword'],
      Product: ['contactMaker', 'contactMakerOpening', 'contactMakerLogin', 'contactMakerError'],
      Orders: ['invoiceDownload', 'invoiceDownloading', 'invoiceError'],
      Chat: [
        'title',
        'threadsTitle',
        'threadsEmpty',
        'selectThread',
        'messagesEmpty',
        'composerLabel',
        'send',
        'attachPhoto',
        'attachmentRejected',
        'flagMessage',
        'flaggedMessage',
        'openError'
      ],
      Reviews: ['title', 'average', 'empty', 'verified', 'formTitle', 'submit', 'duplicate', 'error'],
      Account: [
        'title',
        'sessionsTitle',
        'revoke',
        'revokeAll',
        'exportJson',
        'anonymizeSubmit',
        'anonymizeConfirmLabel',
        'anonymizeSuccess'
      ],
      ResetPassword: ['title', 'requestSubmit', 'confirmTitle', 'newPasswordLabel', 'invalidToken']
    };
    for (const locale of ['en', 'de'] as const) {
      const messages = readMessages(locale);
      for (const [namespace, keys] of Object.entries(requiredKeys)) {
        expect(Object.keys(messages[namespace]).sort(), `${locale}.${namespace}`).toEqual(
          expect.arrayContaining(keys)
        );
      }
    }
  });
});

describe('chat client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('opens a thread with the shop slug, product id and bearer token', async () => {
    signedInWindow();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(threadPayload(), 201));
    vi.stubGlobal('fetch', fetchMock);

    const thread = await openOrGetThread({shopSlug: 'clay-studio', productId: 11});

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/chats/threads`);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({shop_slug: 'clay-studio', product_id: 11});
    expect((init.headers as Headers).get('Authorization')).toBe('Bearer access-1');
    expect(thread.id).toBe(7);
    expect(thread.unread_count).toBe(2);
  });

  it('parses the inbox with the unread total', async () => {
    signedInWindow();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({threads: [threadPayload()], total_unread: 2}));
    vi.stubGlobal('fetch', fetchMock);

    const inbox = await fetchChatThreads();

    expect(inbox.threads).toHaveLength(1);
    expect(inbox.total_unread).toBe(2);
  });

  it('parses a message list and maps api errors', async () => {
    signedInWindow();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({thread_id: 7, messages: [messagePayload()]}))
      .mockResolvedValueOnce(jsonResponse({detail: 'Chat thread not found'}, 404));
    vi.stubGlobal('fetch', fetchMock);

    const messages = await fetchThreadMessages(7);
    expect(messages[0]?.body).toBe('Hi there');

    const failure: unknown = await fetchThreadMessages(99).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ChatApiError);
    expect(failure).toMatchObject({status: 404, detail: 'Chat thread not found'});
  });

  it('sends text messages to the thread endpoint', async () => {
    signedInWindow();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(messagePayload(), 201));
    vi.stubGlobal('fetch', fetchMock);

    const message = await sendThreadMessage(7, 'Is this dish washer safe?');

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/chats/threads/7/messages`);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({body: 'Is this dish washer safe?'});
    expect(message.id).toBe(31);
  });

  it('uploads attachments as multipart form data', async () => {
    signedInWindow();
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(messagePayload({body: '', attachment_url: '/uploads/chat/7/a.webp'}), 201)
    );
    vi.stubGlobal('fetch', fetchMock);
    const file = new File(['binary'], 'photo.webp', {type: 'image/webp'});

    const message = await uploadThreadAttachment(7, file);

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/chats/threads/7/attachments`);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect((init.headers as Headers).get('Content-Type')).toBeNull();
    const body = init.body as FormData;
    expect(body.get('file')).not.toBeNull();
    expect(message.attachment_url).toBe('/uploads/chat/7/a.webp');
  });

  it('flags a message', async () => {
    signedInWindow();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(messagePayload({is_flagged: true})));
    vi.stubGlobal('fetch', fetchMock);

    const message = await flagChatMessage(31);

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/chats/messages/31/flag`);
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST');
    expect(message.is_flagged).toBe(true);
  });
});

describe('reviews, invoices and account client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('posts a verified review for a sub-order', async () => {
    signedInWindow();
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          id: 3,
          sub_order_id: 15,
          product_id: 11,
          rating: 5,
          comment: 'Beautiful glaze',
          author_label: 'b***@example.test',
          created_at: '2026-01-02T08:00:00Z'
        },
        201
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const review = await createVerifiedReview(15, {
      productId: 11,
      rating: 5,
      comment: 'Beautiful glaze'
    });

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/orders/sub-orders/15/reviews`);
    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)).toEqual({
      product_id: 11,
      rating: 5,
      comment: 'Beautiful glaze'
    });
    expect(review.rating).toBe(5);
  });

  it('parses product reviews with the average rating', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        product_slug: 'blue-mug',
        reviews: [
          {
            id: 3,
            sub_order_id: 15,
            product_id: 11,
            rating: 5,
            comment: '',
            author_label: 'b***@example.test',
            created_at: '2026-01-02T08:00:00Z'
          }
        ],
        average_rating: '4.5',
        reviews_count: 1
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const reviews = await fetchProductReviews('blue-mug');

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/products/blue-mug/reviews`);
    expect(reviews.average_rating).toBe(4.5);
    expect(reviews.reviews_count).toBe(1);
  });

  it('downloads the invoice pdf with the bearer token and file name', async () => {
    signedInWindow();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Blob(['%PDF-1.4'], {type: 'application/pdf'}), {
        status: 200,
        headers: {'Content-Disposition': 'attachment; filename="INV-HM-1001.pdf"'}
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const filename = await downloadOrderInvoicePdf(42);

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/orders/42/invoice.pdf`);
    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer access-1');
    expect(filename).toBe('INV-HM-1001.pdf');
  });

  it('requests and confirms a password reset', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({status: 'accepted'}))
      .mockResolvedValueOnce(new Response(null, {status: 204}));
    vi.stubGlobal('fetch', fetchMock);

    await requestPasswordReset('buyer@example.test');
    await confirmPasswordReset('reset-token', 'new-secret-123');

    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/auth/password-reset/request`);
    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)).toEqual({
      email: 'buyer@example.test'
    });
    expect(fetchMock.mock.calls[1][0]).toBe(`${DEFAULT_API_URL}/api/auth/password-reset/confirm`);
    expect(JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string)).toEqual({
      token: 'reset-token',
      new_password: 'new-secret-123'
    });
  });

  it('lists active sessions and revokes one or all of them', async () => {
    signedInWindow();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse([
          {
            id: 4,
            device_info: 'Firefox',
            created_at: '2026-01-01T10:00:00Z',
            expires_at: '2026-02-01T10:00:00Z'
          }
        ])
      )
      .mockResolvedValueOnce(new Response(null, {status: 204}))
      .mockResolvedValueOnce(new Response(null, {status: 204}));
    vi.stubGlobal('fetch', fetchMock);

    const sessions = await fetchActiveSessions();
    expect(sessions[0]?.device_info).toBe('Firefox');

    await revokeSessionById(4);
    expect(fetchMock.mock.calls[1][0]).toBe(`${DEFAULT_API_URL}/api/auth/sessions/4`);
    expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe('DELETE');

    await revokeAllSessions();
    expect(fetchMock.mock.calls[2][0]).toBe(`${DEFAULT_API_URL}/api/auth/sessions/revoke-all`);
    expect(readStoredTokens()).toBeNull();
  });

  it('exports the gdpr json and anonymizes the account', async () => {
    signedInWindow();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Blob(['{}'], {type: 'application/json'}), {
          status: 200,
          headers: {'Content-Disposition': 'attachment; filename="gdpr-export-5.json"'}
        })
      )
      .mockResolvedValueOnce(new Response(null, {status: 204}));
    vi.stubGlobal('fetch', fetchMock);

    const filename = await downloadGdprExportJson();
    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_API_URL}/api/auth/me/export`);
    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer access-1');
    expect(filename).toBe('gdpr-export-5.json');

    await anonymizeMyAccount();
    expect(fetchMock.mock.calls[1][0]).toBe(`${DEFAULT_API_URL}/api/auth/me/anonymize`);
    expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe('POST');
    expect(readStoredTokens()).toBeNull();
  });

  it('decides when a sub-order can be reviewed and an invoice downloaded', () => {
    expect(canReviewSubOrder('delivered')).toBe(true);
    expect(canReviewSubOrder('completed')).toBe(true);
    expect(canReviewSubOrder('shipped')).toBe(false);
    expect(canDownloadInvoice('paid', '2026-01-01T10:00:00Z')).toBe(true);
    expect(canDownloadInvoice('pending_payment', null)).toBe(false);
    expect(canDownloadInvoice('cancelled', '2026-01-01T10:00:00Z')).toBe(false);
  });
});
