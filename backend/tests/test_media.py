from decimal import Decimal
from io import BytesIO
from pathlib import Path
from uuid import uuid4

import pytest
from PIL import ExifTags, Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.media.image_processor import (
    FULL_MAX_EDGE,
    THUMB_MAX_EDGE,
    CorruptedImageError,
    ImageTooLargeError,
    InvalidImageFormatError,
    process_product_image,
)
from app.media.storage import InvalidStoragePathError, StorageService
from app.models.product import Category, Product, ProductImage
from app.models.shop import Shop
from app.models.user import User

GPS_IFD = ExifTags.IFD.GPSInfo


def build_exif(*, orientation: int | None = None, with_gps: bool = False) -> bytes:
    exif = Image.Exif()
    exif[0x010F] = "HandmadeCam"
    exif[0x0110] = "TestBody"
    if orientation is not None:
        exif[0x0112] = orientation
    if with_gps:
        gps = exif.get_ifd(GPS_IFD)
        gps[ExifTags.GPS.GPSLatitudeRef] = "N"
        gps[ExifTags.GPS.GPSLatitude] = (52.0, 31.0, 12.0)
        gps[ExifTags.GPS.GPSLongitudeRef] = "E"
        gps[ExifTags.GPS.GPSLongitude] = (13.0, 24.0, 36.0)
    return exif.tobytes()


def build_image_bytes(
    *,
    size: tuple[int, int] = (1200, 800),
    image_format: str = "JPEG",
    exif: bytes | None = None,
) -> bytes:
    buffer = BytesIO()
    image = Image.new("RGB", size, (180, 120, 90))
    save_options: dict[str, object] = {"format": image_format}
    if exif is not None:
        save_options["exif"] = exif
    image.save(buffer, **save_options)
    return buffer.getvalue()


def read_image(data: bytes) -> Image.Image:
    image = Image.open(BytesIO(data))
    image.load()
    return image


def test_media_pipeline_produces_webp_thumb_and_full() -> None:
    processed = process_product_image(build_image_bytes(size=(3000, 2000)))

    assert (processed.width, processed.height) == (3000, 2000)
    thumb = read_image(processed.thumb_bytes)
    full = read_image(processed.full_bytes)
    assert thumb.format == "WEBP"
    assert full.format == "WEBP"
    assert max(thumb.size) == THUMB_MAX_EDGE
    assert thumb.size == (400, 267)
    assert max(full.size) == FULL_MAX_EDGE
    assert full.size == (1600, 1067)


def test_media_pipeline_does_not_upscale_small_images() -> None:
    processed = process_product_image(build_image_bytes(size=(200, 150)))

    assert read_image(processed.thumb_bytes).size == (200, 150)
    assert read_image(processed.full_bytes).size == (200, 150)


@pytest.mark.parametrize("image_format", ["PNG", "WEBP"])
def test_media_pipeline_accepts_png_and_webp_sources(image_format: str) -> None:
    processed = process_product_image(build_image_bytes(size=(900, 600), image_format=image_format))

    assert read_image(processed.thumb_bytes).format == "WEBP"
    assert read_image(processed.full_bytes).size == (900, 600)


def test_media_pipeline_applies_exif_orientation_before_stripping() -> None:
    source = build_image_bytes(size=(1200, 800), exif=build_exif(orientation=6))

    processed = process_product_image(source)

    assert (processed.width, processed.height) == (800, 1200)
    assert read_image(processed.full_bytes).size == (800, 1200)


def test_media_pipeline_strips_exif_and_gps_metadata() -> None:
    source = build_image_bytes(size=(1200, 800), exif=build_exif(orientation=1, with_gps=True))
    source_exif = read_image(source).getexif()
    assert source_exif.get(0x010F) == "HandmadeCam"
    assert source_exif.get_ifd(GPS_IFD) != {}

    processed = process_product_image(source)

    for data in (processed.thumb_bytes, processed.full_bytes):
        result = read_image(data)
        assert dict(result.getexif()) == {}
        assert result.getexif().get_ifd(GPS_IFD) == {}
        assert "exif" not in result.info
        assert "xmp" not in result.info


def test_media_pipeline_rejects_unsupported_format() -> None:
    with pytest.raises(InvalidImageFormatError):
        process_product_image(build_image_bytes(image_format="BMP"))


def test_media_pipeline_rejects_oversized_payload() -> None:
    data = build_image_bytes(size=(400, 400))

    with pytest.raises(ImageTooLargeError):
        process_product_image(data, max_bytes=len(data) - 1)


@pytest.mark.parametrize(
    "payload",
    [b"", b"definitely not an image", build_image_bytes(size=(400, 400))[:200]],
)
def test_media_pipeline_rejects_broken_payloads(payload: bytes) -> None:
    with pytest.raises(CorruptedImageError):
        process_product_image(payload)


def test_media_storage_saves_and_deletes_bytes(tmp_path: Path) -> None:
    storage = StorageService(tmp_path)

    relative = storage.save_bytes(b"webp-bytes", "products/shop-1/full.webp")

    assert relative == "products/shop-1/full.webp"
    assert storage.exists(relative) is True
    assert (tmp_path / "products" / "shop-1" / "full.webp").read_bytes() == b"webp-bytes"
    assert storage.delete_file(relative) is True
    assert storage.delete_file(relative) is False
    assert storage.exists(relative) is False


@pytest.mark.parametrize(
    "bad_path",
    ["../escape.webp", "products/../../escape.webp", "/etc/passwd", "products\\full.webp", "", "."],
)
def test_media_storage_rejects_path_traversal(tmp_path: Path, bad_path: str) -> None:
    storage = StorageService(tmp_path)

    with pytest.raises(InvalidStoragePathError):
        storage.save_bytes(b"x", bad_path)

    assert not (tmp_path.parent / "escape.webp").exists()


def test_product_models_can_be_persisted(db_session: Session) -> None:
    user = User(email=f"media-{uuid4().hex}@example.com")
    db_session.add(user)
    db_session.flush()
    shop = Shop(user_id=user.id, slug=f"shop-{uuid4().hex[:12]}", name="Keramikwerkstatt")
    category = Category(slug=f"cat-{uuid4().hex[:12]}", name={"en": "Ceramics", "de": "Keramik"})
    db_session.add_all([shop, category])
    db_session.flush()
    product = Product(
        shop_id=shop.id,
        category_id=category.id,
        slug=f"product-{uuid4().hex[:12]}",
        title={"en": "Clay mug", "de": "Tonbecher"},
        description={"en": "Handmade mug", "de": "Handgemachter Becher"},
        price=Decimal("49.90"),
    )
    db_session.add(product)
    db_session.flush()
    image = ProductImage(
        product_id=product.id,
        thumb_path=f"products/{product.id}/thumb.webp",
        full_path=f"products/{product.id}/full.webp",
    )
    db_session.add(image)
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(Product).where(Product.id == product.id))
    assert stored is not None
    assert stored.price == Decimal("49.90")
    assert stored.vat_rate == Decimal("19.00")
    assert stored.stock == 1
    assert stored.is_unique is True
    assert stored.is_published is True
    assert stored.views_count == 0
    assert stored.likes_count == 0
    assert stored.title == {"en": "Clay mug", "de": "Tonbecher"}
    assert stored.created_at is not None
    assert stored.updated_at is not None

    stored_image = db_session.scalar(select(ProductImage).where(ProductImage.id == image.id))
    assert stored_image is not None
    assert stored_image.product_id == product.id
    assert stored_image.position == 0
    assert stored_image.full_path == f"products/{product.id}/full.webp"

    stored_category = db_session.scalar(select(Category).where(Category.id == category.id))
    assert stored_category is not None
    assert stored_category.name == {"en": "Ceramics", "de": "Keramik"}
