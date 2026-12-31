from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO
from typing import Mapping
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.order import Order, OrderItem, OrderStatus, SubOrder
from app.models.shop import Shop
from app.models.user import User, UserRole

DEFAULT_INVOICE_LOCALE = "en"
MONEY_QUANT = Decimal("0.01")
HUNDRED = Decimal("100")
# Item row text is capped because reportlab cannot split one table row across pages
MAX_ITEM_TITLE_LENGTH = 160
UNAVAILABLE_ORDER_STATUSES = frozenset(
    {
        OrderStatus.PENDING_PAYMENT.value,
        OrderStatus.CANCELLED.value,
        OrderStatus.EXPIRED.value,
    }
)

LABELS: dict[str, dict[str, str]] = {
    "en": {
        "title": "INVOICE",
        "invoice_no": "Invoice number",
        "order_no": "Order number",
        "issued_on": "Invoice date",
        "payment": "Payment method",
        "ship_to": "Delivery address",
        "seller": "Seller",
        "vat_id": "VAT ID",
        "item": "Item",
        "qty": "Qty",
        "unit": "Unit price",
        "vat": "VAT rate",
        "line_total": "Line total",
        "subtotal": "Subtotal (incl. VAT)",
        "vat_included": "VAT included",
        "grand_total": "Total",
        "note": "This invoice was generated electronically and is valid without a signature.",
    },
    "de": {
        "title": "RECHNUNG",
        "invoice_no": "Rechnungsnummer",
        "order_no": "Bestellnummer",
        "issued_on": "Rechnungsdatum",
        "payment": "Zahlungsart",
        "ship_to": "Lieferadresse",
        "seller": "Verkäufer",
        "vat_id": "USt-IdNr.",
        "item": "Artikel",
        "qty": "Menge",
        "unit": "Einzelpreis",
        "vat": "USt.-Satz",
        "line_total": "Gesamtpreis",
        "subtotal": "Zwischensumme (inkl. USt.)",
        "vat_included": "Enthaltene USt.",
        "grand_total": "Gesamtbetrag",
        "note": "Diese Rechnung wurde elektronisch erstellt und ist ohne Unterschrift gültig.",
    },
}


class InvoiceError(Exception):
    """Base class for PDF invoice errors."""


class InvoiceNotFoundError(InvoiceError):
    """Order is missing or the requester is neither its buyer nor a superadmin."""


class InvoiceNotAvailableError(InvoiceError):
    """An unpaid or cancelled order has no invoice."""


@dataclass(frozen=True)
class SellerSection:
    shop: Shop
    items: list[OrderItem]


def build_order_invoice_pdf(
    session: Session, requester: User, order_id: int
) -> tuple[str, bytes]:
    order = _load_accessible_order(session, requester, order_id)
    if order.status in UNAVAILABLE_ORDER_STATUSES:
        raise InvoiceNotAvailableError(order.status)

    locale = _resolve_locale(order.locale)
    labels = LABELS[locale]
    sections = _load_sections(session, order)

    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        title=f"INV-{order.order_number}",
        author="Handmade Market",
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
    )
    document.build(_build_story(order, sections, labels, locale))
    return f"invoice-{order.order_number}.pdf", buffer.getvalue()


def _load_accessible_order(session: Session, requester: User, order_id: int) -> Order:
    order = session.get(Order, order_id)
    if order is None:
        raise InvoiceNotFoundError(order_id)
    is_owner = order.buyer_id == requester.id
    if not is_owner and requester.role != UserRole.SUPERADMIN:
        raise InvoiceNotFoundError(order_id)
    return order


def _resolve_locale(locale: str | None) -> str:
    return locale if locale in LABELS else DEFAULT_INVOICE_LOCALE


def _load_sections(session: Session, order: Order) -> list[SellerSection]:
    rows = session.execute(
        select(SubOrder, Shop)
        .join(Shop, Shop.id == SubOrder.shop_id)
        .where(SubOrder.order_id == order.id)
        .order_by(SubOrder.id)
    ).all()
    if not rows:
        return []
    sub_order_ids = [sub_order.id for sub_order, _ in rows]
    items = list(
        session.scalars(
            select(OrderItem)
            .where(OrderItem.sub_order_id.in_(sub_order_ids))
            .order_by(OrderItem.id)
        )
    )
    return [
        SellerSection(
            shop=shop,
            items=[item for item in items if item.sub_order_id == sub_order.id],
        )
        for sub_order, shop in rows
    ]


def _build_story(
    order: Order,
    sections: list[SellerSection],
    labels: Mapping[str, str],
    locale: str,
) -> list[object]:
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "InvoiceTitle", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=22, leading=26
    )
    section_style = ParagraphStyle("InvoiceSection", parent=title_style, fontSize=12, leading=15)
    body_style = ParagraphStyle(
        "InvoiceBody", parent=styles["BodyText"], fontName="Helvetica", fontSize=9.5, leading=13
    )
    note_style = ParagraphStyle("InvoiceNote", parent=body_style, fontSize=8, leading=11)

    story: list[object] = [
        Paragraph(labels["title"], title_style),
        Spacer(1, 6 * mm),
        _meta_table(order, labels, body_style),
        Spacer(1, 5 * mm),
        Paragraph(f"<b>{labels['ship_to']}</b>", body_style),
        Paragraph(_address_html(order.shipping_address), body_style),
        Spacer(1, 6 * mm),
    ]
    for seller in sections:
        story.extend(_section_flowables(seller, labels, locale, body_style, section_style))
        story.append(Spacer(1, 4 * mm))
    story.append(_totals_table(order, sections, labels, body_style))
    story.append(Spacer(1, 8 * mm))
    story.append(Paragraph(labels["note"], note_style))
    return story


def _meta_table(order: Order, labels: Mapping[str, str], style: ParagraphStyle) -> Table:
    issued = order.paid_at or order.created_at
    rows = [
        (labels["invoice_no"], f"INV-{order.order_number}"),
        (labels["order_no"], order.order_number),
        (labels["issued_on"], issued.strftime("%Y-%m-%d")),
        (labels["payment"], order.payment_provider.title()),
    ]
    table = Table(
        [
            [Paragraph(f"<b>{name}</b>", style), Paragraph(escape(value), style)]
            for name, value in rows
        ],
        colWidths=[45 * mm, 80 * mm],
    )
    table.setStyle(
        TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)])
    )
    return table


def _address_html(address: Mapping[str, str]) -> str:
    lines = [
        address.get("full_name", ""),
        address.get("street", ""),
        f"{address.get('postal_code', '')} {address.get('city', '')}".strip(),
        address.get("country_code", "").upper(),
    ]
    return "<br/>".join(escape(line) for line in lines if line)


def _section_flowables(
    seller: SellerSection,
    labels: Mapping[str, str],
    locale: str,
    body_style: ParagraphStyle,
    section_style: ParagraphStyle,
) -> list[object]:
    shop = seller.shop
    seller_lines = [f"<b>{labels['seller']}: {escape(shop.legal_name or shop.name)}</b>"]
    if shop.legal_address:
        seller_lines.append(escape(shop.legal_address))
    if shop.vat_id:
        seller_lines.append(f"{labels['vat_id']}: {escape(shop.vat_id)}")
    return [
        Paragraph(escape(shop.name), section_style),
        Paragraph("<br/>".join(seller_lines), body_style),
        Spacer(1, 2 * mm),
        _items_table(seller.items, labels, locale, body_style),
    ]


def _items_table(
    items: list[OrderItem], labels: Mapping[str, str], locale: str, style: ParagraphStyle
) -> Table:
    rows: list[list[object]] = [
        [labels["item"], labels["qty"], labels["unit"], labels["vat"], labels["line_total"]]
    ]
    for item in items:
        rows.append(
            [
                Paragraph(escape(_describe_item(item, locale)), style),
                str(item.quantity),
                _money_text(item.unit_price),
                f"{item.vat_rate:.2f}%",
                _money_text(item.line_total),
            ]
        )
    table = Table(rows, colWidths=[74 * mm, 14 * mm, 28 * mm, 22 * mm, 30 * mm], repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("BACKGROUND", (0, 0), (-1, 0), colors.whitesmoke),
                ("LINEBELOW", (0, 0), (-1, 0), 0.75, colors.grey),
                ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    return table


def _totals_table(
    order: Order,
    sections: list[SellerSection],
    labels: Mapping[str, str],
    style: ParagraphStyle,
) -> Table:
    items = [item for seller in sections for item in seller.items]
    subtotal = _money(sum((Decimal(item.line_total) for item in items), Decimal("0")))
    vat_included = _money(sum((_vat_included(item) for item in items), Decimal("0")))
    total = _money(Decimal(order.total_amount))
    rows = [
        [Paragraph(escape(labels["subtotal"]), style), Paragraph(_money_text(subtotal), style)],
        [Paragraph(escape(labels["vat_included"]), style), Paragraph(_money_text(vat_included), style)],
        [
            Paragraph(f"<b>{escape(labels['grand_total'])}</b>", style),
            Paragraph(f"<b>{_money_text(total)}</b>", style),
        ],
    ]
    table = Table(rows, colWidths=[100 * mm, 40 * mm])
    table.setStyle(
        TableStyle(
            [
                ("ALIGN", (1, 0), (1, -1), "RIGHT"),
                ("LINEABOVE", (0, -1), (-1, -1), 0.75, colors.grey),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return table


def _describe_item(item: OrderItem, locale: str) -> str:
    description = _pick_localized(item.title_snapshot, locale)
    variant = item.variant_snapshot or {}
    variant_title = _pick_localized(variant.get("title"), locale)
    text = f"{description} - {variant_title}" if variant_title else description
    return _clamp_item_text(text)


def _clamp_item_text(text: str) -> str:
    """Truncates a free-form item label so one table row always fits the page frame."""
    if len(text) <= MAX_ITEM_TITLE_LENGTH:
        return text
    return f"{text[: MAX_ITEM_TITLE_LENGTH - 1].rstrip()}…"


def _pick_localized(value: Mapping[str, str] | None, locale: str) -> str:
    if not value:
        return ""
    for candidate_locale in (locale, DEFAULT_INVOICE_LOCALE, "de"):
        candidate = value.get(candidate_locale)
        if candidate:
            return str(candidate)
    return next((str(text) for text in value.values() if text), "")


def _vat_included(item: OrderItem) -> Decimal:
    # Line totals are gross: VAT is the portion already contained in the price
    gross = Decimal(item.line_total)
    rate = Decimal(item.vat_rate) / HUNDRED
    return _money(gross - gross / (Decimal("1") + rate))


def _money(value: Decimal) -> Decimal:
    return Decimal(value).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


def _money_text(value: Decimal) -> str:
    return f"{_money(Decimal(value)):.2f} EUR"
