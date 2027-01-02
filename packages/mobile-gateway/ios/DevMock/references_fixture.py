"""File paths in a cat's reply (Task 640 ⑨), as the gateway answers for them: a made-up project the host reads from.

Only words the message has are answered (a path with its `:line` taken off, as written or as a link writes it), never a
place on the Mac: no absolute path, no worktree, no hash.
"""

import re
from urllib.parse import quote

MODIFIED = "2027-01-01T18:30:00.000Z"
REPORT = ("---\ntitle: Weekly report\nowner: demo\n---\n# Weekly report\n\nThe phone now shows **file tags**.\n\n"
          "- Tags open a preview\n- Lines are numbered\n\n| Part | State |\n| --- | --- |\n| Gateway | done |\n")
APP = "\n".join(["// app.ts: a made-up file for the preview"] + [f"export const line{n} = {n};" for n in range(2, 201)])
README = "Demo project\n\nRun it with `make demo`.\n"

# path -> (mime, words, or None for a file that is not text)
FILES = {
    "docs/report.md": ("text/markdown", REPORT),
    "src/app.ts": ("text/plain", APP),
    "README": ("text/plain", README),
    "notes.md": ("text/markdown", "# Notes\n\nNothing yet.\n"),
    "docs/demo.md": ("text/markdown", "\n".join(f"Rule {n}: a made-up line." for n in range(1, 31))),
    "assets/logo.png": ("image/png", None),
}
FOLDERS = {"docs/", "src/", "assets/"}
LIMIT = 24 * 1024


def _path(reference):
    return re.sub(r":[1-9][0-9]*(?::[1-9][0-9]*)?$", "", reference)


def _line(reference):
    found = re.search(r":([1-9][0-9]*)(?::[1-9][0-9]*)?$", reference)
    return int(found.group(1)) if found else None


def admitted(text, reference):
    """The gateway's check: the path, with its line taken off, is in the message's words (as written, or encoded as a
    link writes it)."""
    path = _path(reference)
    return bool(path) and (path in text or quote(path, safe="/~:@!$&'()*+,;=") in text)


def _target(reference):
    path = _path(reference)
    name = path.rstrip("/").split("/")[-1]
    folder = path.rstrip("/")[: -len(name)] if "/" in path.rstrip("/") else ""
    line = _line(reference)
    if path in FOLDERS:
        return {"kind": "directory", "name": name, "directory": folder, "line": None, "mime": None, "size": None,
                "modifiedAt": MODIFIED}
    if path in FILES:
        mime, words = FILES[path]
        size = len(words.encode()) if words is not None else 18_240
        return {"kind": "file", "name": name, "directory": folder, "line": line, "mime": mime, "size": size,
                "modifiedAt": MODIFIED}
    # Written out as a path but not there: gone (the host's `isExplicitChatPathReference`). A bare word is not a path.
    return {"kind": "missing"} if explicit(reference) else None


def explicit(value):
    """`isExplicitChatPathReference`: rooted, or a file name with an extension that has a letter, and a folder or a line."""
    found = re.search(r"(?:^|/)([^/]+)\.([a-z0-9_-]+)(?::([1-9][0-9]*)(?::[1-9][0-9]*)?)?$", value, re.I)
    return bool(re.match(r"^(?:/|~/|\.\.?/)", value)) or bool(
        found and ("/" in value or found.group(3)) and re.search(r"[^\W\d]|[_-]", found.group(1) + found.group(2)))


def resolve(text, references):
    """POST …/references: one result per asked reference, in order; words the message lacks get nothing."""
    return [{"reference": r, "target": _target(r) if admitted(text, r) else None} for r in references]


def preview(text, reference):
    """GET …/references/preview: (status, body)."""
    if not admitted(text, reference):
        return 404, {"code": "reference_not_found", "message": "Not a path in this message"}
    target = _target(reference)
    if target is None:
        return 404, {"code": "reference_not_found", "message": "Not a path in this message"}
    if target["kind"] != "file":
        return 200, target
    mime, words = FILES[_path(reference)]
    if words is None:
        return 200, {**target, "lineCount": None, "preview": None, "reason": "binary"}
    lines = words.split("\n")
    line = target["line"]
    start = max(1, line - 20) if line else 1
    end = min(len(lines), line + 80) if line else min(len(lines), 120)
    shown, used = [], 0
    for words_of_line in lines[start - 1:end]:
        used += len(words_of_line.encode()) + 1
        if used > LIMIT:
            break
        shown.append(words_of_line)
    truncated = start + len(shown) - 1 < len(lines)
    return 200, {**target, "lineCount": len(lines),
                 "preview": {"startLine": start, "lines": shown, "truncated": truncated}}
