import hashlib
import hmac
import json
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Protocol

import httpx2
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.order import Order, PaymentProvider, WebhookEvent
from app.services.order_service import (
    InvalidOrderTransitionError,
    OrderNotFoundError,
    mark_order_paid,
)

STRIPE_API_BASE = "https://api.stripe.com"
STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300
STRIPE_PAID_EVENTS = frozenset({"checkout.session.completed", "checkout.session.async_payment_succeeded"})
PAYPAL_PAID_EVENTS = frozenset({"PAYMENT.CAPTURE.COMPLETED", "CHECKOUT.ORDER.COMPLETED"})
PAYPAL_REQUIRED_HEADERS = (
    "paypal-transmission-id", "paypal-transmission-time", "paypal-transmission-sig",
    "paypal-cert-url", "paypal-auth-algo",
)
GATEWAY_TIMEOUT_SECONDS = 15.0
MONEY_PLACES = Decimal("0.01")
CENTS = Decimal("100")


class PaymentError(Exception):
    """Base error of the payment layer."""


class PaymentProviderNotConfiguredError(PaymentError):
    """Provider credentials are missing in settings."""


class PaymentGatewayRequestError(PaymentError):
    """Provider API call failed or returned an unusable payload."""


class WebhookSignatureError(PaymentError):
    """Webhook signature is missing, stale or forged."""


@dataclass(frozen=True)
class PaymentCheckoutSession:
    provider: str
    session_id: str
    checkout_url: str


@dataclass(frozen=True)
class ParsedWebhookEvent:
    provider: str
    event_id: str
    event_type: str
    order_id: int | None
    payment_session_id: str | None
    is_paid: bool


class PaymentGateway(Protocol):
    provider: str

    def create_checkout_session(self, *, order: Order) -> PaymentCheckoutSession: ...

    def parse_webhook(self, *, payload: bytes, headers: Mapping[str, str]) -> ParsedWebhookEvent: ...


def _amount_cents(amount: Decimal) -> int:
    return int((Decimal(amount) * CENTS).to_integral_value(rounding=ROUND_HALF_UP))


def _amount_string(amount: Decimal) -> str:
    return str(Decimal(amount).quantize(MONEY_PLACES, rounding=ROUND_HALF_UP))


def _header(headers: Mapping[str, str], name: str) -> str | None:
    lowered = name.lower()
    for key, value in headers.items():
        if key.lower() == lowered:
            return value
    return None


def _send(request: Callable[[], httpx2.Response]) -> httpx2.Response:
    try:
        return request()
    except httpx2.HTTPError as exc:
        raise PaymentGatewayRequestError("payment gateway is unreachable") from exc


def _json_object(response: httpx2.Response) -> dict[str, object]:
    if response.is_error:
        raise PaymentGatewayRequestError(f"gateway responded with status {response.status_code}")
    try:
        data = response.json()
    except ValueError as exc:
        raise PaymentGatewayRequestError("gateway returned a non-JSON body") from exc
    if not isinstance(data, dict):
        raise PaymentGatewayRequestError("gateway returned an unexpected payload")
    return data


def _decode_webhook_json(payload: bytes) -> dict[str, object]:
    try:
        data = json.loads(payload.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise PaymentError("webhook payload is not valid JSON") from exc
    if not isinstance(data, dict):
        raise PaymentError("webhook payload is not a JSON object")
    return data


def _parse_int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _checkout_urls(order: Order, frontend_base_url: str) -> tuple[str, str]:
    base, locale = frontend_base_url.rstrip("/"), order.locale or "en"
    return (
        f"{base}/{locale}/orders?order_id={order.id}&status=success",
        f"{base}/{locale}/cart?order_id={order.id}&status=cancel",
    )


def _client_for(http_client: httpx2.Client | None) -> tuple[httpx2.Client, bool]:
    # Injected client is owned by the caller and must stay open across calls
    if http_client is not None:
        return http_client, False
    return httpx2.Client(timeout=GATEWAY_TIMEOUT_SECONDS), True




class StripeGateway:
    provider = PaymentProvider.STRIPE.value

    def __init__(
        self,
        *,
        secret_key: str,
        webhook_secret: str,
        frontend_base_url: str,
        http_client: httpx2.Client | None = None,
    ) -> None:
        if not secret_key or not webhook_secret:
            raise PaymentProviderNotConfiguredError("Stripe credentials are not configured")
        self._secret_key = secret_key
        self._webhook_secret = webhook_secret
        self._frontend_base_url = frontend_base_url
        self._http_client = http_client

    def create_checkout_session(self, *, order: Order) -> PaymentCheckoutSession:
        success_url, cancel_url = _checkout_urls(order, self._frontend_base_url)
        form = {
            "mode": "payment",
            "success_url": success_url,
            "cancel_url": cancel_url,
            "line_items[0][quantity]": "1",
            "line_items[0][price_data][currency]": "eur",
            "line_items[0][price_data][unit_amount]": str(_amount_cents(order.total_amount)),
            "line_items[0][price_data][product_data][name]": f"Handmade Market order {order.order_number}",
            "metadata[order_id]": str(order.id),
            "metadata[order_number]": order.order_number,
            "payment_intent_data[metadata][order_id]": str(order.id),
        }
        headers = {
            "Authorization": f"Bearer {self._secret_key}",
            "Idempotency-Key": order.idempotency_key,
        }
        client, owned = _client_for(self._http_client)
        try:
            response = _send(
                lambda: client.post(
                    f"{STRIPE_API_BASE}/v1/checkout/sessions", data=form, headers=headers
                )
            )
        finally:
            if owned:
                client.close()

        data = _json_object(response)
        session_id = data.get("id")
        checkout_url = data.get("url")
        if not isinstance(session_id, str) or not isinstance(checkout_url, str):
            raise PaymentGatewayRequestError("Stripe session response is missing id or url")
        return PaymentCheckoutSession(
            provider=self.provider, session_id=session_id, checkout_url=checkout_url
        )

    def parse_webhook(self, *, payload: bytes, headers: Mapping[str, str]) -> ParsedWebhookEvent:
        self._verify_signature(payload=payload, headers=headers)
        body = _decode_webhook_json(payload)
        event_id = body.get("id")
        event_type = body.get("type")
        data = body.get("data")
        session_object = data.get("object") if isinstance(data, dict) else None
        if not isinstance(event_id, str) or not isinstance(event_type, str) or not isinstance(session_object, dict):
            raise PaymentError("Stripe webhook payload is incomplete")

        metadata = session_object.get("metadata")
        order_id = _parse_int(metadata.get("order_id")) if isinstance(metadata, dict) else None
        session_id = session_object.get("id")
        payment_status = session_object.get("payment_status")
        is_paid = event_type in STRIPE_PAID_EVENTS and payment_status in (None, "paid")
        return ParsedWebhookEvent(
            provider=self.provider,
            event_id=event_id,
            event_type=event_type,
            order_id=order_id,
            payment_session_id=session_id if isinstance(session_id, str) else None,
            is_paid=is_paid,
        )

    def _verify_signature(self, *, payload: bytes, headers: Mapping[str, str]) -> None:
        header = _header(headers, "Stripe-Signature")
        if header is None:
            raise WebhookSignatureError("missing Stripe-Signature header")
        timestamp: int | None = None
        signatures: list[str] = []
        for part in header.split(","):
            key, _, value = part.strip().partition("=")
            if key == "t" and value.isdigit():
                timestamp = int(value)
            elif key == "v1" and value:
                signatures.append(value)
        if timestamp is None or not signatures:
            raise WebhookSignatureError("malformed Stripe-Signature header")
        # Replay guard: only signatures produced within the tolerance window are accepted
        if abs(int(time.time()) - timestamp) > STRIPE_SIGNATURE_TOLERANCE_SECONDS:
            raise WebhookSignatureError("Stripe signature timestamp is outside the tolerance")

        signed_payload = f"{timestamp}.".encode("utf-8") + payload
        expected = hmac.new(
            self._webhook_secret.encode("utf-8"), signed_payload, hashlib.sha256
        ).hexdigest()
        if not any(hmac.compare_digest(expected, candidate) for candidate in signatures):
            raise WebhookSignatureError("Stripe signature does not match")


class PayPalGateway:
    provider = PaymentProvider.PAYPAL.value

    def __init__(
        self,
        *,
        client_id: str,
        client_secret: str,
        webhook_id: str,
        api_base: str,
        frontend_base_url: str,
        http_client: httpx2.Client | None = None,
    ) -> None:
        if not client_id or not client_secret or not webhook_id:
            raise PaymentProviderNotConfiguredError("PayPal credentials are not configured")
        self._client_id = client_id
        self._client_secret = client_secret
        self._webhook_id = webhook_id
        self._api_base = api_base.rstrip("/")
        self._frontend_base_url = frontend_base_url
        self._http_client = http_client

    def create_checkout_session(self, *, order: Order) -> PaymentCheckoutSession:
        success_url, cancel_url = _checkout_urls(order, self._frontend_base_url)
        body = {
            "intent": "CAPTURE",
            "purchase_units": [
                {
                    "reference_id": order.order_number,
                    "custom_id": str(order.id),
                    "description": f"Handmade Market order {order.order_number}",
                    "amount": {
                        "currency_code": "EUR",
                        "value": _amount_string(order.total_amount),
                    },
                }
            ],
            "application_context": {
                "brand_name": "Handmade Market",
                "user_action": "PAY_NOW",
                "return_url": success_url,
                "cancel_url": cancel_url,
            },
        }
        headers = {
            "Authorization": f"Bearer {self._fetch_access_token()}",
            "Content-Type": "application/json",
            "PayPal-Request-Id": order.idempotency_key,
        }
        response = self._post_json(f"{self._api_base}/v2/checkout/orders", headers=headers, body=body)
        data = _json_object(response)
        session_id = data.get("id")
        checkout_url = _approve_link(data.get("links"))
        if not isinstance(session_id, str) or checkout_url is None:
            raise PaymentGatewayRequestError("PayPal order response is missing the approve link")
        return PaymentCheckoutSession(
            provider=self.provider, session_id=session_id, checkout_url=checkout_url
        )

    def _fetch_access_token(self) -> str:
        client, owned = _client_for(self._http_client)
        try:
            response = _send(
                lambda: client.post(
                    f"{self._api_base}/v1/oauth2/token",
                    data={"grant_type": "client_credentials"},
                    auth=(self._client_id, self._client_secret),
                    headers={"Accept": "application/json"},
                )
            )
        finally:
            if owned:
                client.close()
        data = _json_object(response)
        token = data.get("access_token")
        if not isinstance(token, str):
            raise PaymentGatewayRequestError("PayPal token response is missing access_token")
        return token

    def _post_json(
        self, url: str, *, headers: Mapping[str, str], body: Mapping[str, object]
    ) -> httpx2.Response:
        client, owned = _client_for(self._http_client)
        try:
            return _send(lambda: client.post(url, json=body, headers=headers))
        finally:
            if owned:
                client.close()

    def parse_webhook(self, *, payload: bytes, headers: Mapping[str, str]) -> ParsedWebhookEvent:
        event = _decode_webhook_json(payload)
        event_id = event.get("id")
        event_type = event.get("event_type")
        resource = event.get("resource")
        if not isinstance(event_id, str) or not isinstance(event_type, str) or not isinstance(resource, dict):
            raise PaymentError("PayPal webhook payload is incomplete")
        self._verify_signature(event=event, headers=headers)
        return ParsedWebhookEvent(
            provider=self.provider,
            event_id=event_id,
            event_type=event_type,
            order_id=_paypal_order_id(resource),
            payment_session_id=_paypal_session_id(resource),
            is_paid=event_type in PAYPAL_PAID_EVENTS,
        )

    def _verify_signature(
        self, *, event: Mapping[str, object], headers: Mapping[str, str]
    ) -> None:
        # PayPal has no shared-secret signature: the event must be echoed back to the Verify API
        transmission = {name: _header(headers, name) for name in PAYPAL_REQUIRED_HEADERS}
        if any(value is None for value in transmission.values()):
            raise WebhookSignatureError("PayPal transmission headers are missing")
        body = {
            "auth_algo": transmission["paypal-auth-algo"],
            "cert_url": transmission["paypal-cert-url"],
            "transmission_id": transmission["paypal-transmission-id"],
            "transmission_sig": transmission["paypal-transmission-sig"],
            "transmission_time": transmission["paypal-transmission-time"],
            "webhook_id": self._webhook_id,
            "webhook_event": event,
        }
        response = self._post_json(
            f"{self._api_base}/v1/notifications/verify-webhook-signature",
            headers={
                "Authorization": f"Bearer {self._fetch_access_token()}",
                "Content-Type": "application/json",
            },
            body=body,
        )
        if _json_object(response).get("verification_status") != "SUCCESS":
            raise WebhookSignatureError("PayPal webhook signature verification failed")


def _approve_link(links: object) -> str | None:
    if not isinstance(links, list):
        return None
    hrefs = [link.get("href") for link in links if isinstance(link, dict) and link.get("rel") == "approve"]
    return hrefs[0] if hrefs and isinstance(hrefs[0], str) else None


def _paypal_order_id(resource: Mapping[str, object]) -> int | None:
    candidates: list[object] = [resource.get("custom_id")]
    units = resource.get("purchase_units")
    if isinstance(units, list):
        candidates += [unit.get("custom_id") for unit in units if isinstance(unit, dict)]
    return next((order_id for order_id in map(_parse_int, candidates) if order_id is not None), None)


def _paypal_session_id(resource: Mapping[str, object]) -> str | None:
    supplementary = resource.get("supplementary_data")
    related = supplementary.get("related_ids") if isinstance(supplementary, dict) else None
    candidate = related.get("order_id") if isinstance(related, dict) else resource.get("id")
    return candidate if isinstance(candidate, str) else None


def build_payment_gateway(provider: str) -> PaymentGateway:
    settings = get_settings()
    if provider == PaymentProvider.STRIPE.value:
        return StripeGateway(
            secret_key=settings.STRIPE_SECRET_KEY, webhook_secret=settings.STRIPE_WEBHOOK_SECRET,
            frontend_base_url=settings.FRONTEND_BASE_URL,
        )
    if provider == PaymentProvider.PAYPAL.value:
        return PayPalGateway(
            client_id=settings.PAYPAL_CLIENT_ID, client_secret=settings.PAYPAL_CLIENT_SECRET,
            webhook_id=settings.PAYPAL_WEBHOOK_ID, api_base=settings.PAYPAL_API_BASE,
            frontend_base_url=settings.FRONTEND_BASE_URL,
        )
    raise PaymentProviderNotConfiguredError(f"Unknown payment provider: {provider}")


def process_payment_webhook(session: Session, event: ParsedWebhookEvent) -> str:
    """Record a verified provider event once; settle the order only on the first paid event."""
    known = select(WebhookEvent.id).where(
        WebhookEvent.provider == event.provider, WebhookEvent.event_id == event.event_id
    )
    if session.scalar(known) is not None:
        return "duplicate"
    session.add(WebhookEvent(provider=event.provider, event_id=event.event_id, event_type=event.event_type))
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        return "duplicate"
    if not event.is_paid or event.order_id is None:
        session.commit()
        return "ignored"
    try:
        mark_order_paid(session, event.order_id, payment_session_id=event.payment_session_id)
    except (OrderNotFoundError, InvalidOrderTransitionError):
        session.commit()
        return "ignored"
    return "processed"

