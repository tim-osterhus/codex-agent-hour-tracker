"""Measured time from Antigravity conversation metadata, without decoding content."""

from __future__ import annotations

import os
import sqlite3
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from .session_io import walk_files

_NS = 1_000_000_000
_MAX_RECORD = 8 * 1024 * 1024


@dataclass
class Timing:
    intervals: dict[bytes, set[tuple[int, int]]] = field(default_factory=lambda: defaultdict(set))
    unreadable: int = 0

    def add(self, identity: bytes, start: int | None, end: int | None) -> None:
        if not start or not end:  # Unset timestamps are absent, not damaged.
            return
        if start > end:
            raise ValueError("reversed interval")
        if start < end:
            self.intervals[identity].add((start, end))

    def daily_hours(self, timezone: ZoneInfo) -> dict[date, float]:
        totals: dict[date, int] = defaultdict(int)
        for intervals in self.intervals.values():
            covered = 0
            for start, end in sorted(intervals):
                # Count overlap once, and each interval's new time on its own start date.
                if end > covered:
                    _add_day(totals, start, end - max(start, covered), timezone)
                    covered = end
        return {day: duration / (_NS * 3600) for day, duration in totals.items()}


def _add_day(totals: dict[date, int], start: int, elapsed: int, timezone: ZoneInfo) -> None:
    try:
        day = datetime.fromtimestamp(start // _NS, timezone).date()
    except (ValueError, OverflowError, OSError):
        return
    totals[day] += elapsed


def _antigravity_roots() -> set[Path]:
    configured = os.environ.get("ANTIGRAVITY_DATA_DIR")
    if configured:
        roots = (Path(p.strip()).expanduser() for p in configured.split(",") if p.strip())
        return {root / "conversations" if _is_dir(root / "conversations") else root for root in roots}
    home = Path.home()
    names = ("antigravity", "antigravity-cli", "antigravity-ide", "antigravity-backup", "antigravity-acp")
    config = Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    return {home / ".gemini" / name / "conversations" for name in names} | {
        config / "antigravity" / "conversations"
    }


def _is_dir(path: Path) -> bool:
    try:
        return path.is_dir()
    except OSError:  # Python 3.13 and earlier raise when the parent is unreadable.
        return False


def antigravity_timing() -> Timing:
    result = Timing()
    seen: set[Path] = set()

    def skipped() -> None:
        result.unreadable += 1

    for directory in _antigravity_roots():
        for path in walk_files(directory, lambda name: name.endswith(".db"), skipped):
            try:
                resolved = path.resolve()
                if resolved not in seen:
                    seen.add(resolved)
                    _antigravity_db(resolved, result)
            except (OSError, RuntimeError, sqlite3.Error, UnicodeError, ValueError):
                skipped()
    return result


def _antigravity_db(path: Path, result: Timing) -> None:
    # Only query the trajectory ID and bounded CortexStepMetadata. The step
    # payload, error details, prompts, and results are in other columns.
    # A read-only open of a WAL database still creates -wal and -shm files beside it.
    # Without a WAL there is nothing newer to read, so immutable avoids that write.
    # Other journal modes need the normal open, which sees locks and crash recovery.
    with path.open("rb") as file:
        wal_mode = file.read(20)[18:] == b"\x02\x02"
    wal = path.with_name(path.name + "-wal")
    options = "?mode=ro&immutable=1" if wal_mode and not wal.exists() else "?mode=ro"
    con = sqlite3.connect(path.as_uri() + options, uri=True, timeout=1.0)
    try:
        con.execute("PRAGMA trusted_schema=OFF")
        con.execute("PRAGMA query_only=ON")
        tables = {name for (name,) in con.execute(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('steps','trajectory_meta')"
        )}
        if "steps" not in tables:
            result.unreadable += 1
            return
        identity = path.stem
        if "trajectory_meta" in tables:
            rows = con.execute("SELECT trajectory_id FROM trajectory_meta LIMIT 2").fetchall()
            if len(rows) == 1 and isinstance(rows[0][0], str) and rows[0][0]:
                identity = rows[0][0]
        key = identity.encode("utf-8")
        for (blob,) in con.execute(
            "SELECT CASE WHEN length(metadata) <= ? THEN metadata END "
            "FROM steps WHERE metadata IS NOT NULL", (_MAX_RECORD,)
        ):
            if not isinstance(blob, bytes):
                result.unreadable += 1
                continue
            try:
                metadata = _proto_fields(memoryview(blob), {1, 7, 8, 9, 32})
                # Generation starts at creation and ends when generation
                # finishes. For execution steps use their explicit start/end.
                intervals = [(1, 7), (32, 8)] if 9 in metadata else [(32, 8)]
            except ValueError:
                result.unreadable += 1
                continue
            damaged = False
            for start, end in intervals:
                try:
                    result.add(key, _stamp(metadata.get(start)), _stamp(metadata.get(end)))
                except ValueError:
                    damaged = True
            result.unreadable += damaged
    finally:
        con.close()


def _varint(data: memoryview, at: int) -> tuple[int, int]:
    value = 0
    for shift in range(0, 70, 7):
        if at >= len(data):
            break
        byte = data[at]
        at += 1
        if shift == 63 and byte > 1:
            break
        value |= (byte & 127) << shift
        if byte < 128:
            return value, at
    raise ValueError("invalid protobuf varint")


def _proto_fields(data: memoryview, wanted: set[int]) -> dict[int, int | memoryview]:
    fields: dict[int, int | memoryview] = {}
    at = 0
    while at < len(data):
        tag, at = _varint(data, at)
        field_number, wire = divmod(tag, 8)
        if not field_number:
            raise ValueError("invalid protobuf field")
        if wire == 0:
            value, at = _varint(data, at)
            if field_number in wanted:
                fields[field_number] = value
            continue
        if wire == 2:
            length, at = _varint(data, at)
        elif wire in (1, 5):
            length = 8 if wire == 1 else 4
        else:
            raise ValueError("unsupported protobuf field")
        end = at + length
        if end > len(data):
            raise ValueError("truncated protobuf field")
        if wire == 2 and field_number in wanted:
            fields[field_number] = data[at:end]
        at = end
    return fields


def _stamp(blob: int | memoryview | None) -> int | None:
    if not isinstance(blob, memoryview):
        return None
    fields = _proto_fields(blob, {1, 2})
    stamp = _ns_timestamp(fields.get(1, 0), fields.get(2, 0))
    if stamp is None:
        raise ValueError("invalid timestamp")
    return stamp


def _ns_timestamp(seconds: object, nanos: object) -> int | None:
    if type(seconds) is int and type(nanos) is int and 0 <= seconds < 253402300800 and 0 <= nanos < _NS:
        return seconds * _NS + nanos
    return None
