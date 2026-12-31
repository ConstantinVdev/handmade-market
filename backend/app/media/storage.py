from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path, PurePosixPath

from app.core.config import BACKEND_DIR, get_settings


class StorageError(Exception):
    """Base error for the local media storage."""


class InvalidStoragePathError(StorageError):
    """Relative path escapes the media root or is malformed."""


class StorageService:
    """Stores media bytes on the local filesystem under a single root directory."""

    def __init__(self, root: Path | str) -> None:
        self._root = _resolve_root(root)

    @property
    def root(self) -> Path:
        return self._root

    def resolve_path(self, relative_path: str) -> Path:
        """Maps a relative media path to an absolute path inside the root."""
        parts = _normalize_parts(relative_path)
        candidate = self._root.joinpath(*parts).resolve()
        if candidate != self._root and self._root not in candidate.parents:
            raise InvalidStoragePathError(f"Path escapes media root: {relative_path!r}")
        return candidate

    def save_bytes(self, data: bytes, relative_path: str) -> str:
        """Writes bytes to the given relative path and returns its normalized form."""
        target = self.resolve_path(relative_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return target.relative_to(self._root).as_posix()

    def delete_file(self, relative_path: str) -> bool:
        """Removes a stored file; returns False when it does not exist."""
        target = self.resolve_path(relative_path)
        if not target.is_file():
            return False
        target.unlink()
        return True

    def delete_files(self, relative_paths: Iterable[str]) -> int:
        return sum(1 for path in relative_paths if self.delete_file(path))

    def exists(self, relative_path: str) -> bool:
        return self.resolve_path(relative_path).is_file()

    def ensure_root(self) -> Path:
        self._root.mkdir(parents=True, exist_ok=True)
        return self._root


def _resolve_root(root: Path | str) -> Path:
    path = Path(root)
    if not path.is_absolute():
        # Relative MEDIA_ROOT is anchored at the backend package directory, not the process cwd
        path = BACKEND_DIR / path
    resolved = path.resolve()
    resolved.mkdir(parents=True, exist_ok=True)
    return resolved


def _normalize_parts(relative_path: str) -> tuple[str, ...]:
    if not relative_path or "\\" in relative_path:
        raise InvalidStoragePathError(f"Invalid media path: {relative_path!r}")
    pure = PurePosixPath(relative_path)
    if pure.is_absolute():
        raise InvalidStoragePathError(f"Absolute media path is not allowed: {relative_path!r}")
    parts = tuple(part for part in pure.parts if part not in {"", "."})
    if not parts or any(part == ".." for part in parts):
        raise InvalidStoragePathError(f"Invalid media path: {relative_path!r}")
    return parts


@lru_cache
def get_storage_service() -> StorageService:
    return StorageService(get_settings().MEDIA_ROOT)
