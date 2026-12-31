from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError
from PIL.Image import Image as PILImage

ALLOWED_INPUT_FORMATS = frozenset({"JPEG", "PNG", "WEBP"})
MAX_UPLOAD_BYTES = 8 * 1024 * 1024
THUMB_MAX_EDGE = 400
FULL_MAX_EDGE = 1600
WEBP_QUALITY = 82


class ImageProcessingError(Exception):
    """Base error for the product image pipeline."""


class InvalidImageFormatError(ImageProcessingError):
    """Payload is an image, but not in one of the allowed input formats."""


class ImageTooLargeError(ImageProcessingError):
    """Payload exceeds the byte limit or has unsafe pixel dimensions."""


class CorruptedImageError(ImageProcessingError):
    """Payload is empty, truncated or not an image at all."""


@dataclass(frozen=True)
class ProcessedImage:
    thumb_bytes: bytes
    full_bytes: bytes
    width: int
    height: int


def process_product_image(data: bytes, *, max_bytes: int = MAX_UPLOAD_BYTES) -> ProcessedImage:
    """Validates an upload and returns EXIF-free WebP variants for thumb and full views."""
    if not data:
        raise CorruptedImageError("Image payload is empty")
    if len(data) > max_bytes:
        raise ImageTooLargeError(f"Image exceeds {max_bytes} bytes")

    try:
        raw = Image.open(BytesIO(data))
    except UnidentifiedImageError as exc:
        raise CorruptedImageError("Payload is not a recognizable image") from exc
    except Image.DecompressionBombError as exc:
        raise ImageTooLargeError("Image dimensions are too large") from exc
    except OSError as exc:
        raise CorruptedImageError("Image payload is corrupted") from exc

    with raw:
        image_format = (raw.format or "").upper()
        if image_format not in ALLOWED_INPUT_FORMATS:
            raise InvalidImageFormatError(f"Unsupported image format: {image_format or 'unknown'}")
        try:
            # Orientation is baked into pixels first, otherwise rotated photos lose their EXIF fix
            oriented = ImageOps.exif_transpose(raw)
            clean = _to_clean_image(oriented)
        except OSError as exc:
            raise CorruptedImageError("Image payload is corrupted") from exc

    full = _resize_within(clean, FULL_MAX_EDGE)
    thumb = _resize_within(clean, THUMB_MAX_EDGE)
    return ProcessedImage(
        thumb_bytes=_encode_webp(thumb),
        full_bytes=_encode_webp(full),
        width=clean.width,
        height=clean.height,
    )


def _to_clean_image(image: PILImage) -> PILImage:
    has_alpha = image.mode in {"RGBA", "LA", "PA"} or (
        image.mode == "P" and "transparency" in image.info
    )
    converted = image.convert("RGBA" if has_alpha else "RGB")
    # Explicit reset: Pillow copies `info` on convert, and WebP saving would reuse exif/xmp from it
    converted.info = {}
    return converted


def _resize_within(image: PILImage, max_edge: int) -> PILImage:
    longest_edge = max(image.size)
    if longest_edge <= max_edge:
        return image.copy()
    scale = max_edge / longest_edge
    new_size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    return image.resize(new_size, Image.Resampling.LANCZOS)


def _encode_webp(image: PILImage) -> bytes:
    buffer = BytesIO()
    image.save(buffer, format="WEBP", quality=WEBP_QUALITY, method=4)
    return buffer.getvalue()
