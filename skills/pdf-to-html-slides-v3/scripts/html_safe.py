#!/usr/bin/env python3
"""Context-safe serialization for data consumed by HTML and JavaScript."""

import json


def html_safe_json(value, *, indent=None):
    """Serialize JSON without allowing text to close a script/data element."""
    return (
        json.dumps(value, ensure_ascii=False, indent=indent)
        .replace("&", "\\u0026")
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )
