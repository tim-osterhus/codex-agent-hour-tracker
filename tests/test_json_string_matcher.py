"""The compiled JSON string matcher must accept exactly what the byte walk did."""

from __future__ import annotations

import json
import random
import unittest

from agent_hour_tracker.scanner import _json_string_pattern, _skip_json_string

_ORDINARY = _json_string_pattern(possessive=False)  # Used by CPython before 3.11.5.


def _reference_codepoint(raw_line: bytes, cursor: int) -> int | None:
    first = raw_line[cursor]
    if 0xC2 <= first <= 0xDF:
        continuation_count = 1
    elif 0xE0 <= first <= 0xEF:
        continuation_count = 2
    elif 0xF0 <= first <= 0xF4:
        continuation_count = 3
    else:
        return None
    end = cursor + continuation_count + 1
    if end > len(raw_line):
        return None
    continuation = raw_line[cursor + 1 : end]
    if any(byte not in range(0x80, 0xC0) for byte in continuation):
        return None
    if first == 0xE0 and continuation[0] < 0xA0:
        return None
    if first == 0xED and continuation[0] >= 0xA0:
        return None
    if first == 0xF0 and continuation[0] < 0x90:
        return None
    if first == 0xF4 and continuation[0] >= 0x90:
        return None
    return end


def _reference_skip(raw_line: bytes, cursor: int) -> int | None:
    """Find a valid JSON string's end without copying its contents."""

    if cursor >= len(raw_line) or raw_line[cursor] != ord('"'):
        return None
    cursor += 1
    while cursor < len(raw_line):
        byte = raw_line[cursor]
        if byte == ord('"'):
            return cursor + 1
        if byte == ord("\\"):
            cursor += 1
            if cursor >= len(raw_line):
                return None
            escaped = raw_line[cursor]
            if escaped == ord("u"):
                if cursor + 4 >= len(raw_line):
                    return None
                if any(
                    digit not in b"0123456789abcdefABCDEF"
                    for digit in raw_line[cursor + 1 : cursor + 5]
                ):
                    return None
                cursor += 5
            elif escaped in b'"\\/bfnrt':
                cursor += 1
            else:
                return None
        elif byte < 0x20:
            return None
        elif byte >= 0x80:
            cursor = _reference_codepoint(raw_line, cursor)
            if cursor is None:
                return None
        else:
            cursor += 1
    return None


class JsonStringMatcherTests(unittest.TestCase):
    def assert_same(self, raw: bytes, cursor: int = 0) -> None:
        expected = _reference_skip(raw, cursor)
        self.assertEqual(_skip_json_string(raw, cursor), expected, (raw, cursor))
        ordinary = _ORDINARY.match(raw, cursor)
        self.assertEqual(ordinary and ordinary.end(), expected, (raw, cursor))

    def test_every_one_and_two_byte_body(self) -> None:
        for first in range(256):
            self.assert_same(b'"' + bytes((first,)) + b'"')
            for second in range(256):
                self.assert_same(b'"' + bytes((first, second)) + b'"')

    def test_utf8_boundaries(self) -> None:
        edges = (0x7F, 0x80, 0x8F, 0x90, 0x9F, 0xA0, 0xBF, 0xC0)
        for lead in range(0xC0, 0x100):
            for second in edges:
                for third in edges:
                    self.assert_same(bytes((34, lead, second, third, 34)))
                    for fourth in edges:
                        self.assert_same(bytes((34, lead, second, third, fourth, 34)))

    def test_random_fragments(self) -> None:
        rng = random.Random(20261224)
        parts = (b'"', b"\\", b"\\u", b"\\u00e9", b"\\u12", b"\\n", b"\\x", b"a", b"{", b"\n",
                 b"\x00", "é".encode(), "漢".encode(), "🙂".encode(), b"\xed\xa0\x80", b"\xf5", b"text ")
        for _ in range(30_000):
            raw = b"".join(rng.choices(parts, k=rng.randrange(12)))
            self.assert_same(raw)
            self.assert_same(b'"' + raw, rng.randrange(3))
            self.assert_same(b'"' + raw + b'"')

    def test_long_string_does_not_exhaust_the_matcher(self) -> None:
        raw = json.dumps(("text \\ \"quoted\" é🙂\n" * 200_000), ensure_ascii=False).encode()
        self.assertEqual(_skip_json_string(raw, 0), len(raw))
        self.assertIsNone(_skip_json_string(raw[:-1], 0))


if __name__ == "__main__":
    unittest.main()
