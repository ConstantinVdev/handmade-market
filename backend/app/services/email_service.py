from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from enum import StrEnum

DEFAULT_EMAIL_LOCALE = "en"
MONEY_QUANT = Decimal("0.01")


class EmailTemplate(StrEnum):
    ORDER_CONFIRMED = "order_confirmed"
    ORDER_SHIPPED = "order_shipped"


TEMPLATES: dict[str, dict[EmailTemplate, dict[str, str]]] = {
    "en": {
        EmailTemplate.ORDER_CONFIRMED: {
            "subject": "Your Handmade Market order {order_number} is confirmed",
            "body": (
                "Hello,\n\n"
                "thank you for your order {order_number}.\n"
                "Total: {total} {currency}\n"
                "Items: {items_count}\n\n"
                "We will let you know as soon as your parcel is on its way.\n\n"
                "Handmade Market\n"
            ),
        },
        EmailTemplate.ORDER_SHIPPED: {
            "subject": "Your Handmade Market order {order_number} has been shipped",
            "body": (
                "Hello,\n\n"
                "your parcel for order {order_number} is on its way.\n"
                "Carrier: {tracking_carrier}\n"
                "Tracking number: {tracking_number}\n\n"
                "Handmade Market\n"
            ),
        },
    },
    "de": {
        EmailTemplate.ORDER_CONFIRMED: {
            "subject": "Ihre Bestellung {order_number} bei Handmade Market ist bestätigt",
            "body": (
                "Guten Tag,\n\n"
                "vielen Dank für Ihre Bestellung {order_number}.\n"
                "Gesamtbetrag: {total} {currency}\n"
                "Artikel: {items_count}\n\n"
                "Wir melden uns, sobald Ihr Paket unterwegs ist.\n\n"
                "Handmade Market\n"
            ),
        },
        EmailTemplate.ORDER_SHIPPED: {
            "subject": "Ihre Bestellung {order_number} bei Handmade Market wurde versandt",
            "body": (
                "Guten Tag,\n\n"
                "Ihr Paket zur Bestellung {order_number} ist unterwegs.\n"
                "Versanddienstleister: {tracking_carrier}\n"
                "Sendungsnummer: {tracking_number}\n\n"
                "Handmade Market\n"
            ),
        },
    },
}


@dataclass(frozen=True)
class EmailMessage:
    to: str
    subject: str
    body: str
    locale: str
    template: EmailTemplate


@dataclass
class EmailOutbox:
    """In-memory outbox: keeps rendered emails instead of talking to SMTP."""

    _messages: list[EmailMessage] = field(default_factory=list)

    @property
    def messages(self) -> tuple[EmailMessage, ...]:
        return tuple(self._messages)

    def send(self, message: EmailMessage) -> EmailMessage:
        self._messages.append(message)
        return message

    def clear(self) -> None:
        self._messages.clear()


def build_order_confirmation_email(
    *,
    to: str,
    locale: str,
    order_number: str,
    total_amount: Decimal,
    items_count: int,
    currency: str = "EUR",
) -> EmailMessage:
    return _render(
        EmailTemplate.ORDER_CONFIRMED,
        to=to,
        locale=locale,
        values={
            "order_number": order_number,
            "total": f"{Decimal(total_amount).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP):.2f}",
            "currency": currency,
            "items_count": str(items_count),
        },
    )


def build_order_shipped_email(
    *,
    to: str,
    locale: str,
    order_number: str,
    tracking_carrier: str,
    tracking_number: str,
) -> EmailMessage:
    return _render(
        EmailTemplate.ORDER_SHIPPED,
        to=to,
        locale=locale,
        values={
            "order_number": order_number,
            "tracking_carrier": tracking_carrier,
            "tracking_number": tracking_number,
        },
    )


def resolve_email_locale(locale: str | None) -> str:
    return locale if locale in TEMPLATES else DEFAULT_EMAIL_LOCALE


def _render(
    template: EmailTemplate, *, to: str, locale: str, values: dict[str, str]
) -> EmailMessage:
    resolved_locale = resolve_email_locale(locale)
    bundle = TEMPLATES[resolved_locale][template]
    return EmailMessage(
        to=to,
        subject=bundle["subject"].format(**values),
        body=bundle["body"].format(**values),
        locale=resolved_locale,
        template=template,
    )
