import {authorizedFetch} from '@/lib/auth';

export const CHAT_POLL_INTERVAL_MS = 8000;
export const CHAT_UNREAD_POLL_INTERVAL_MS = 30000;
export const MAX_CHAT_MESSAGE_LENGTH = 2000;

export interface ChatThread {
  id: number;
  shop_id: number;
  shop_slug: string;
  shop_name: string;
  buyer_id: number;
  buyer_email: string;
  counterpart_name: string;
  product_id: number | null;
  last_message_preview: string | null;
  last_message_has_attachment: boolean;
  last_message_at: string;
  unread_count: number;
  created_at: string;
}

export interface ChatInbox {
  threads: ChatThread[];
  total_unread: number;
}

export interface ChatMessage {
  id: number;
  thread_id: number;
  sender_id: number;
  body: string;
  attachment_url: string | null;
  is_read: boolean;
  is_flagged: boolean;
  created_at: string;
}

export interface OpenThreadInput {
  shopSlug: string;
  productId?: number | null;
}

export class ChatApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'ChatApiError';
    this.status = status;
    this.detail = detail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

function parseChatThread(value: unknown): ChatThread | null {
  if (!isRecord(value) || !isCount(value.id)) {
    return null;
  }
  const productId = value.product_id === null || value.product_id === undefined ? null : value.product_id;
  if (
    !isString(value.shop_slug) || !isString(value.shop_name) || !isString(value.buyer_email) ||
    !isString(value.counterpart_name) || !isCount(value.shop_id) || !isCount(value.buyer_id) ||
    !(productId === null || isCount(productId)) || !isNullableString(value.last_message_preview) ||
    !isBoolean(value.last_message_has_attachment) || !isString(value.last_message_at) ||
    !isCount(value.unread_count) || !isString(value.created_at)
  ) {
    return null;
  }
  return {
    id: value.id,
    shop_id: value.shop_id,
    shop_slug: value.shop_slug,
    shop_name: value.shop_name,
    buyer_id: value.buyer_id,
    buyer_email: value.buyer_email,
    counterpart_name: value.counterpart_name,
    product_id: productId,
    last_message_preview: value.last_message_preview,
    last_message_has_attachment: value.last_message_has_attachment,
    last_message_at: value.last_message_at,
    unread_count: value.unread_count,
    created_at: value.created_at
  };
}

function parseChatMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value) || !isCount(value.id)) {
    return null;
  }
  if (
    !isCount(value.thread_id) || !isCount(value.sender_id) || !isString(value.body) ||
    !isNullableString(value.attachment_url) || !isBoolean(value.is_read) ||
    !isBoolean(value.is_flagged) || !isString(value.created_at)
  ) {
    return null;
  }
  return {
    id: value.id,
    thread_id: value.thread_id,
    sender_id: value.sender_id,
    body: value.body,
    attachment_url: value.attachment_url,
    is_read: value.is_read,
    is_flagged: value.is_flagged,
    created_at: value.created_at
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
    throw new ChatApiError(response.status, detail);
  }
  return (await response.json()) as unknown;
}

function expectThread(response: Response, payload: unknown): ChatThread {
  const thread = parseChatThread(payload);
  if (thread === null) {
    throw new ChatApiError(response.status, 'Unexpected chat thread payload');
  }
  return thread;
}

function expectMessage(response: Response, payload: unknown): ChatMessage {
  const message = parseChatMessage(payload);
  if (message === null) {
    throw new ChatApiError(response.status, 'Unexpected chat message payload');
  }
  return message;
}

export async function openOrGetThread(input: OpenThreadInput): Promise<ChatThread> {
  const response = await authorizedFetch('/api/chats/threads', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({shop_slug: input.shopSlug, product_id: input.productId ?? null})
  });
  return expectThread(response, await readJson(response));
}

export async function fetchChatThreads(): Promise<ChatInbox> {
  const response = await authorizedFetch('/api/chats/threads');
  const payload = await readJson(response);
  if (!isRecord(payload) || !Array.isArray(payload.threads) || !isCount(payload.total_unread)) {
    throw new ChatApiError(response.status, 'Unexpected chat inbox payload');
  }
  const threads = payload.threads.map(parseChatThread);
  if (threads.some((thread) => thread === null)) {
    throw new ChatApiError(response.status, 'Unexpected chat thread payload');
  }
  return {
    threads: threads.filter((thread): thread is ChatThread => thread !== null),
    total_unread: payload.total_unread
  };
}

export async function fetchThreadMessages(threadId: number): Promise<ChatMessage[]> {
  const response = await authorizedFetch(`/api/chats/threads/${threadId}/messages`);
  const payload = await readJson(response);
  const rawMessages = isRecord(payload) ? payload.messages : null;
  if (!Array.isArray(rawMessages)) {
    throw new ChatApiError(response.status, 'Unexpected chat message list payload');
  }
  const messages = rawMessages.map(parseChatMessage);
  if (messages.some((message) => message === null)) {
    throw new ChatApiError(response.status, 'Unexpected chat message payload');
  }
  return messages.filter((message): message is ChatMessage => message !== null);
}

export async function sendThreadMessage(threadId: number, body: string): Promise<ChatMessage> {
  const response = await authorizedFetch(`/api/chats/threads/${threadId}/messages`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({body})
  });
  return expectMessage(response, await readJson(response));
}

export async function uploadThreadAttachment(threadId: number, file: File): Promise<ChatMessage> {
  const formData = new FormData();
  formData.append('file', file);
  // Content-Type stays unset so fetch keeps the multipart boundary intact.
  const response = await authorizedFetch(`/api/chats/threads/${threadId}/attachments`, {
    method: 'POST',
    body: formData
  });
  return expectMessage(response, await readJson(response));
}

export async function flagChatMessage(messageId: number): Promise<ChatMessage> {
  const response = await authorizedFetch(`/api/chats/messages/${messageId}/flag`, {
    method: 'POST'
  });
  return expectMessage(response, await readJson(response));
}
