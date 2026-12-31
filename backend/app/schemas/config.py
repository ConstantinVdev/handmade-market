from pydantic import BaseModel


class PublicConfigResponse(BaseModel):
    """Storefront display config: base currency and conversion rates as decimal strings."""

    base_currency: str
    rates: dict[str, str]
