"""The cold reader: packs with only the prose a reader has seen, and the reading diary they produce."""
from __future__ import annotations

from .book import Book, BookError, as_list, parse_yaml, read_text
from .model import Story

# A reader with a gap gets the last words of the newest skipped chapters: prose, because the summaries in the fact
# files can give away things the prose has not told the reader yet.
GAP_CHAPTERS = 8
GAP_WORDS = 150

# Diary lists, in the order they are shown.
LISTS = [("hopes", "Hopes"), ("fears", "Fears"), ("expects", "Expects next"), ("questions", "Wants answered"),
         ("attached", "Cares about"), ("drifted", "Drifted at")]


def diaries(book: Book) -> tuple[dict[int, dict], list[tuple[int, str]]]:
    """Reading diaries by chapter (reader/NNNN.yaml), and the ones that could not be read."""
    out: dict[int, dict] = {}
    bad: list[tuple[int, str]] = []
    for n, p in book._numbered(book.path / "reader", {"yaml", "yml"}).items():
        try:
            data = parse_yaml(read_text(p), book.rel(p))
        except BookError as exc:
            bad.append((n, str(exc)))
            continue
        if isinstance(data, dict):
            out[n] = data
        else:
            bad.append((n, f"{book.rel(p)}: a diary must be a mapping"))
    return out, bad


def entry_text(x) -> str:
    """A diary or plan item as one line: plain text, or a mapping such as {text: ..., confidence: 70}."""
    if not isinstance(x, dict):
        return str(x)
    head = str(x.get("text") or x.get("who") or x.get("quote") or "")
    rest = ", ".join(f"{k}: {v}" for k, v in x.items() if k not in ("text", "who", "quote") and v not in (None, ""))
    return f"{head} ({rest})" if head and rest else head or rest


def diary_lines(d: dict) -> list[str]:
    out = []
    for key, label in LISTS:
        items = [entry_text(x) for x in as_list(d.get(key)) if x]
        out.append(f"**{label}:** " + ("; ".join(items) if items else "(nothing)"))
    if d.get("felt"):
        out.append(f"**Felt:** {d['felt']}")
    return out


def build_readpack(book: Book, n: int) -> tuple[str, str]:
    """What a reader opening chapter n has in their head, then the prose. No plan, canon or secrets.

    An existing diary for n moves to briefs/, so the cold reader starts this chapter fresh.
    """
    if n not in book.chapter_files():
        raise ValueError(f"chapter {n} has no file in chapters/")
    book.briefs_dir.mkdir(parents=True, exist_ok=True)
    old = book._numbered(book.path / "reader", {"yaml", "yml"}).get(n)
    if old:
        old.replace(book.briefs_dir / f"reader-{n:04d}-old.yaml")
    done = [k for k in diaries(book)[0] if k < n]
    last = max(done, default=0)
    cap = max(1, int(book.config["reader_catch_up_chapters"]))
    start = max(last + 1, n - cap + 1)
    out = [f"# Reading pack: {book.title}, chapter {n}",
           f"Genre: {book.config.get('genre') or '-'}. Write your diary to `reader/{n:04d}.yaml`.", ""]
    if last:
        d = diaries(book)[0][last]
        out += [f"## Your diary after chapter {last}", str(d.get("memory") or "(no memory written)").strip(), "",
                *diary_lines(d), ""]
    else:
        out += ["## Your diary", "(Empty: you have not written one yet.)", ""]
    skipped = [k for k in book.chapter_numbers() if last < k < start]
    if skipped:
        tail = skipped[-GAP_CHAPTERS:]
        out += [f"## You skipped chapters {skipped[0]}-{skipped[-1]}",
                "You don't remember these, so being a little lost is fair. Here is how the latest of them ended.", ""]
        out += [f"**Ch {k} ended:** …{' '.join(book.chapter_body(k).split()[-GAP_WORDS:])}\n" for k in tail]
    shown = [k for k in book.chapter_numbers() if start <= k <= n]
    if shown == [n] and n - 1 in book.chapter_files() and not skipped:
        out += [f"## Chapter {n - 1} (you have already read this one)", book.chapter_body(n - 1), ""]
    for k in shown:
        title = (book.chapter_info(k) or {}).get("meta", {}).get("title", "")
        new = " (new: this is the chapter you are reading now)" if k == n else ""
        out += [f"## Chapter {k}{': ' + str(title) if title else ''}{new}", book.chapter_body(k), ""]
    text = "\n".join(out).rstrip() + "\n"
    path = book.briefs_dir / f"read-{n:04d}.md"
    path.write_text(text, encoding="utf-8")
    return book.rel(path), text


def report(book: Book, n: int | None = None) -> str:
    """The diary after chapter n next to what the author intended. For the author, never for the cold reader."""
    ds, bad = diaries(book)
    lines = [f"⚠ {msg}" for _, msg in bad]
    if not ds:
        return "\n".join([*lines, "No reading diary yet. Run `novel.py readpack N`, then the cold-reader agent."])
    n = max(ds) if n is None else n
    if n not in ds:
        raise ValueError(f"no reading diary for chapter {n} (there is one for: {', '.join(map(str, sorted(ds)))})")
    plan = book.plan()
    here = plan.get(n) or {}
    lines += [f"# Cold reader after chapter {n}", "", *diary_lines(ds[n]), "", "## Against the plan"]
    lines.append(f"- Dread you planned: {here.get('dread') or '(none planned)'}")
    lines.append("  Is it among the fears above? If not, the danger isn't on the page yet.")
    if here.get("turn"):
        before = [k for k in ds if k < n]
        if before:
            k = max(before)
            exp = "; ".join(entry_text(x) for x in as_list(ds[k].get("expects")) if x) or "(nothing)"
            lines += [f"- The turn in this chapter: {here['turn']}", f"  Expected after ch {k}: {exp}",
                      "  Did they see it coming? A close match means it was too obvious."]
        else:
            lines.append(f"- The turn in this chapter: {here['turn']} (no earlier diary to compare with)")
    coming = [(m, p["turn"]) for m, p in sorted(plan.items()) if m > n and p.get("turn")]
    lines += [f"- Coming turn, ch {m}: {t}\n  Already in \"Expects next\"? Then change it or mislead them first."
              for m, t in coming]
    hidden = [s for s in Story(book, upto=n).secrets.values() if s["reader"] != "knows"]
    if hidden:
        lines.append("- Secrets the reader isn't meant to know. If they have guessed one, record `reader: suspects` "
                     "or `knows` in the fact file:")
        lines += [f"    - `{s['id']}` ({s['reader'] or 'not recorded'}): {s['text']}" for s in hidden]
    return "\n".join(lines)
