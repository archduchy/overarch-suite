"""Prose audit: cheap, repeatable checks for AI-prose tells, rhythm and web-serial hygiene.

The tiers follow the checklist in `reports/Training Claude for web novels.md`:
 1 default names and settings   2-5 stock phrases (voice, body, atmosphere, filler)   6 over-used words
 7 contrast and fragment patterns   10 density and rhythm   11 repetition across chapters   12 serial hygiene
Tiers 8-9 (Claude's rhetorical moves, telling instead of showing) need a reader: the `craft-judge` agent does them.

Flags are a diagnosis for a line edit, not quotas to drive to zero. Rates are per 1,000 words. The built-in limits
are starting guesses: `novel.py audit --calibrate <folder of human chapters>` replaces them with a human baseline
(`style/audit-baseline.yaml`), and `style/audit.yaml` overrides anything per book.
"""
from __future__ import annotations

import json
import math
import re
import statistics
from dataclasses import asdict, dataclass, field
from pathlib import Path

import yaml

from .book import Book, BookError, _log, as_list, parse_yaml, read_text

# ---- word lists (sources: antislop-sampler and slop-score data files, Hamilton & Mimno, LAMP; see the report) ----
# Banned names: no book, card or setting can switch these off.
BANNED_NAMES = ["Kael", "Kaelen", "Elara", "Vale", "Vance", "Voss"]
BANNED_RE = re.compile(r"\b(?:Kael[a-z]*|Elara|Vale|Vance|Voss|KAEL[A-Z]*|ELARA|VALE|VANCE|VOSS)\b")  # "the vale" is a plain word
DEFAULT_NAMES = ["Elias", "Mara", "Silas", "Lyra", "Thorne", "Seraphina", "Aldric",
                 "Lysander", "Oakhaven", "Whisperwood"]
DEFAULT_ANCHORS = ["lighthouse", "clockmaker", "librarian"]

PHRASES = {
    "voice": [
        r"voice (?:was )?barely (?:above )?a whisper",
        r"\b(?:his|her|their|my|its) voice (?:laced|thick|heavy|tinged|dripping|edged) with\b",
        r",\s*(?:his|her|their|my) voice (?:low|steady|soft|trembling|calm|cold|quiet|tight|rough|hoarse|"
        r"barely|devoid|a low)\b",
        r"\bvoice (?:a|was a) low (?:rumble|growl|murmur)\b",
    ],
    "body": [
        r"\btook a (?:deep|steadying|shaky|shuddering) breath\b",
        r"\bheart (?:pounding|hammering|racing|thundering|thudding) (?:in|against) (?:his|her|their|my) "
        r"(?:chest|ribs)\b",
        r"\bheart (?:skipped|missed) a beat\b",
        r"\bshivers? (?:ran |crawled |went )?down (?:his|her|their|my) spine\b",
        r"\b(?:his|her|their|my) breath (?:caught|hitched)\b",
        r"\b(?:brow|brows) furrowed\b|\bfurrowed (?:his|her|their|my) brow\b",
        r"\beyes widened\b",
        r"\bswallowed hard\b",
        r"\b(?:a|the) breath (?:he|she|they|I) (?:didn't|did not) know (?:he|she|they|I) (?:was|were|had been) holding\b",
        r"\b(?:jaw|jaws) clenched\b|\bclenched (?:his|her|their|my) jaw\b",
        r"\bknuckles (?:turning |turned |went )?white\b",
    ],
    "atmosphere": [
        r"\bsun dipped (?:below|beneath) the horizon\b",
        r"\bcasting long shadows\b",
        r"\bthe air (?:was )?thick with\b",
        r"\bdust motes\b",
        r"\bdimly[- ]lit\b",
        r"\bwords hung in the air\b",
        r"\b(?:the )?room fell (?:silent|quiet)\b",
        r"\bdoor creaked open\b",
        r"\bsilence stretched\b",
        r"\bsmell(?:ed)? of ozone\b",
    ],
    "filler": [
        r"\bcouldn't help but (?:feel|wonder|notice|smile|think)\b",
        r"\ba sense of\b",
        r"\bthe weight of (?:it all|his words|her words|their words|the moment|the world|the decision|what)\b",
        r"\ba mix(?:ture)? of \w+ and \w+",
        r"\bsomething else entirely\b",
        r"\ba flicker of (?:something|\w+)\b",
        r"\bsomething akin to\b",
        r"\bnewfound (?:sense|resolve|determination|confidence)\b",
        r"\bready to face whatever\b",
        r"\ba testament to\b",
        r"\bin that moment\b",
    ],
}
PHRASE_LABELS = {"voice": "voice formulas", "body": "body-reaction cliches", "atmosphere": "atmosphere boilerplate",
                 "filler": "filler abstractions"}

# word -> its forms. Fiction register only; genre staples (realm, sigil, qi...) belong in style/audit.yaml `allow`.
WORDS = {
    "nod": "nod nods nodded nodding", "whisper": "whisper whispers whispered whispering", "gaze": "gaze gazes gazed",
    "shadow": "shadow shadows", "stare": "stare stares stared staring", "echo": "echo echoes echoed echoing",
    "tremble": "tremble trembled trembling", "faint": "faint faintly", "scent": "scent scents",
    "flicker": "flicker flickers flickered flickering", "hesitate": "hesitate hesitated hesitating",
    "lean": "leaned leaning", "pause": "paused pausing", "unease": "unease uneasy", "testament": "testament",
    "relentless": "relentless relentlessly", "intricate": "intricate intricately", "unwavering": "unwavering",
    "shimmer": "shimmer shimmered shimmering", "glint": "glint glinted glinting", "smirk": "smirk smirked smirking",
    "murmur": "murmur murmured murmuring", "tapestry": "tapestry", "palpable": "palpable",
    "linger": "linger lingered lingering", "loom": "loom loomed looming", "tendril": "tendril tendrils",
    "etched": "etched", "ethereal": "ethereal", "unreadable": "unreadable", "wince": "winced wincing",
    "steel": "steeled", "pang": "pang pangs", "thrum": "thrum thrummed thrumming", "ozone": "ozone",
}

# corrective frames only: "not just X but Y", "was not X, but Y", "wasn't X; it was Y" (a plain "did not answer,
# but she smiled" is ordinary narration and must not match)
CONTRAST = [
    r"\bnot (?:just|only|merely|simply) [^.!?\n]{2,60}?,? but\b",
    r"\b(?:is|was|are|were|felt|seemed|sounded|looked) not (?:a |an |the )?\w+(?: \w+)?,? but\b",
    r"\b(?:isn't|wasn't|aren't|weren't) (?:a |an |the )?\w+(?: \w+)?,? but\b",
    r"\b(?:isn't|wasn't|aren't|weren't|is not|was not) (?:just |only |merely )?[^.!?\n]{2,40}?(?:[,;:] |\s*[—–]\s*)"
    r"(?:it's|it is|it was|they're|they were|he was|she was|this was)\b",
]
TRIAD = r"\b\w+(?: \w+)?, \w+(?: \w+)?, (?:and|or) \w+(?: \w+)?\b|\b\w+, \w+ (?:and|or) \w+\b"
LEFTOVERS = (r"\bas an ai\b|\bi hope this\b|\bhere(?: is|'s) (?:the|your) (?:chapter|revised|draft)\b|"
             r"\blet me know if\b|\bword count:|\[insert\b|\bto be continued in the next response\b|"
             r"\bend of chapter \d+\b")
HTML_TAGS = "p|br|div|span|em|i|b|strong|h[1-6]|hr|ul|ol|li|blockquote|center|font|u|sup|sub|a|img|table|tr|td"
MARKUP = rf"(?m)^#{{1,6}} \S|</?(?:{HTML_TAGS})(?:\s[^<>\n]{{0,40}})?/?>|```|\*\*[^*\n]+\*\*|__[^_\n]+__"
SCENE_BREAK = re.compile(r"^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:~\s*){3,}|#|◇+|◆+|o0o)\s*$")
# a block whose first line looks like this is a system/status box (the lines under a [Status] header count too)
BOX_LINE = re.compile(r"^\s*(?:\[[^\]\n]{2,}\]|<[^<>\n]{2,}>|>.*|\|.*\||【.*】|[=─━]{3,}.*)\s*$")

STOP = set("""a about above after again against all almost also am an and any are as at back be because been before
being below between both but by can could did didn't do does doesn't doing don't down during each even every few for
from further get got had hadn't has hasn't have haven't having he he'd he'll he's her here hers herself him himself his
how i i'd i'll i'm i've if in into is isn't it it's its itself just know let like made make me might more most much must
my myself never no nor not now of off on once one only or other our ours out over own said same say says see seemed
she she'd she'll she's should so some still such than that that's the their theirs them themselves then there there's
these they they'd they'll they're this those through to too under until up upon us very was wasn't way we well were
weren't what when where which while who whom why will with without won't would wouldn't yes yet you your yours
yourself again around away came come could'nt felt go going gone just like looked look looking thought think took
time two three first last next eyes hand hands head face moment""".split())

# check code -> (default limit, direction): flag when the value is above (or below) the limit
# Em dash, en dash (except number ranges such as 20–30) and a typed "--". A "---" line on its own is not prose.
DASHES = r"—|(?<!\d)–|–(?!\d)|(?<=[\w,.!?'\"’”])--(?!-)|(?<=\s)--(?=\s)"

DEFAULT_LIMITS = {
    "phrase-voice": (0.4, "above"), "phrase-body": (0.8, "above"), "phrase-atmosphere": (0.4, "above"),
    "phrase-filler": (0.8, "above"), "word": (1.2, "above"), "contrast": (0.4, "above"),
    "not-fragment": (0.4, "above"), "fragments": (10.0, "above"), "triads": (2.5, "above"),
    "sentence-mean": (22.0, "above"), "sentence-cv": (0.40, "below"), "paragraph-sentences": (3.5, "above"),
    "semicolons": (2.5, "above"), "near-repeats": (5, "above"), "echo-ngrams": (6, "above"),
    "boxes-per-scene": (3, "above"),
}
RATE_CHECKS = {"phrase-voice", "phrase-body", "phrase-atmosphere", "phrase-filler", "contrast", "not-fragment",
               "fragments", "triads", "semicolons"}
MAX_QUOTES = 8


@dataclass
class Finding:
    tier: int
    code: str
    label: str
    value: float
    limit: float | None = None
    direction: str = "above"
    unit: str = "per 1k words"
    quotes: list[str] = field(default_factory=list)
    detail: str = ""

    @property
    def flagged(self) -> bool:
        if self.limit is None:
            return False
        return self.value > self.limit if self.direction == "above" else self.value < self.limit

    def line(self) -> str:
        lim = "" if self.limit is None else f" (limit {'≤' if self.direction == 'above' else '≥'} {_num(self.limit)})"
        mark = "FLAG " if self.flagged else "ok   "
        return f"{mark}T{self.tier:<2} {self.label}: {_num(self.value)} {self.unit}{lim}{' - ' + self.detail if self.detail else ''}"


def _num(x) -> str:
    return f"{x:.2f}".rstrip("0").rstrip(".") if isinstance(x, float) else str(x)


# ---- text helpers -----------------------------------------------------------------------------------------------
DIALOGUE = re.compile(r"\"[^\"\n]*\"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』")
QUOTE_CHARS = set("\"“”「」『』")
# British-style 'dialogue': opens after a non-word character, closes on a quote not followed by a letter, so the
# apostrophes in won't / Lin's stay inside (curly ‘’ are straightened first, see Text)
SINGLE_DIALOGUE = re.compile(r"(?<![\w'])'(?=[^\s'])(?:[^'\n]|(?<=\w)'(?=\w))*?[^\s']'(?!\w)")
DIALOGUE_BOTH = re.compile(DIALOGUE.pattern + "|" + SINGLE_DIALOGUE.pattern)


def uses_single_quotes(raw: str) -> bool:
    """True when the text writes dialogue in single quotes: more paragraphs open with ' or ‘ than with " or “."""
    single = len(re.findall(r"(?m)^\s*['‘](?=[A-Z0-9…—-])", raw))
    double = len(re.findall(r"(?m)^\s*[\"“「『]", raw))
    return single > double
SENT_END = re.compile(r"[.!?…][\"”)\]」』]*(\s+)(?=[\"“(\[「『]?[A-Z0-9])")


def split_sentences(par: str, dialogue: re.Pattern = DIALOGUE) -> list[str]:
    """Sentences of one paragraph. Punctuation inside a quote doesn't end the sentence (only a full stop right before
    the closing mark does), so `"Not today. Not ever," he said.` and `"Run!" Lin Feng shouted.` stay whole."""
    masked = list(par)
    for m in dialogue.finditer(par):
        close = m.end() - 1
        for i in range(m.start() + 1, close):
            if masked[i] in ".!?…" and not (i == close - 1 and masked[i] == "."):
                masked[i] = "x"
    masked_s = "".join(masked)
    out, start = [], 0
    for m in SENT_END.finditer(masked_s):
        out.append(par[start:m.start(1)])
        start = m.end(1)
    out.append(par[start:])
    return [x.strip() for x in out if x.strip()]
TOKEN = re.compile(r"[A-Za-z][A-Za-z'’-]*")


class Text:
    """A chapter split into paragraphs and sentences, with narration (dialogue removed) kept alongside."""

    def __init__(self, raw: str, quotes: str = "auto"):
        """quotes: "double", "single" (British 'dialogue') or "auto" (decide from this text)."""
        # curly apostrophes become straight ones (same length, so offsets hold) so one set of patterns fits both
        raw = raw.replace("\r\n", "\n")
        self.single = quotes == "single" or (quotes == "auto" and uses_single_quotes(raw))
        self.dialogue = DIALOGUE_BOTH if self.single else DIALOGUE
        self.raw = raw.replace("’", "'").replace("‘", "'")
        self.paragraphs: list[tuple[int, str]] = []  # (start offset, text) of prose paragraphs (no boxes/breaks)
        self.par_no: list[int] = []  # paragraph number in the file (every non-blank block counts) of each prose one
        block_no = 0
        self.boxes_per_scene: list[int] = [0]
        offset = 0
        for block in re.split(r"(\n\s*\n)", self.raw):
            start = offset
            offset += len(block)
            if not block.strip() or re.fullmatch(r"\n\s*\n", block):
                continue
            lines = [ln for ln in block.split("\n") if ln.strip()]
            block_no += 1
            if len(lines) == 1 and SCENE_BREAK.match(lines[0]):
                self.boxes_per_scene.append(0)
                continue
            if BOX_LINE.match(lines[0]):
                self.boxes_per_scene[-1] += 1
                continue
            self.paragraphs.append((start, block.strip()))
            self.par_no.append(block_no)
        self.prose = "\n\n".join(p for _, p in self.paragraphs)
        self.words = len(TOKEN.findall(self.prose))
        self.sentences: list[str] = []
        self.sent_per_par: list[int] = []
        for _, p in self.paragraphs:
            ss = split_sentences(p.replace("\n", " "), self.dialogue)
            self.sentences += ss
            self.sent_per_par.append(len(ss))
        self.narration_sentences = [s for s in self.sentences if not self.is_dialogue(s)]
        self.narration = self.dialogue.sub(" ", self.prose)
        self.narration_words = len(TOKEN.findall(self.narration))

    def is_dialogue(self, sentence: str) -> bool:
        return _is_dialogue(sentence, self.single)

    def per_1k(self, count: int, words: int | None = None) -> float:
        w = self.words if words is None else words
        return round(count * 1000 / w, 2) if w else 0.0

    def where(self, pos: int, text: str | None = None) -> str:
        """The sentence around `pos` in `text` (default: the prose), labelled with its paragraph number."""
        src = self.prose if text is None else text
        s = max(src.rfind(". ", 0, pos), src.rfind("\n", 0, pos), src.rfind("! ", 0, pos), src.rfind("? ", 0, pos))
        s = 0 if s < 0 else s + 1
        e_cands = [i for i in (src.find(". ", pos), src.find("\n", pos), src.find("! ", pos), src.find("? ", pos))
                   if i >= 0]
        e = min(e_cands) + 1 if e_cands else len(src)
        snippet = re.sub(r"\s+", " ", src[s:e]).strip()
        if len(snippet) > 220:
            snippet = snippet[:217] + "…"
        par = src.count("\n\n", 0, pos)
        if src is not self.raw and par < len(self.par_no):
            return f"¶{self.par_no[par]}: {snippet}"  # prose and narration keep the prose paragraphs' breaks
        file_par = len(re.findall(r"\S\n\s*\n", src[:pos])) + 1
        return f"¶{file_par}: {snippet}"


def _is_dialogue(sentence: str, single: bool = False) -> bool:
    """Any sentence with a quote in it (the quote plus its speech tag) is dialogue, not narration."""
    return any(c in QUOTE_CHARS for c in sentence) or (single and bool(SINGLE_DIALOGUE.search(sentence)))


def _tokens(text: str) -> list[str]:
    return [t.lower().replace("’", "'") for t in TOKEN.findall(text)]


# ---- settings -----------------------------------------------------------------------------------------------------
def _own_words(book: Book) -> set[str]:
    """Words on the novel's own spelling list (app/spelling.json, features/revise.py) are never flagged. The parts of a
    longer name count too, except an ordinary word that has its own limit (the "Whisper" in "Silver Whisper")."""
    try:
        words = json.loads((book.path / "app" / "spelling.json").read_text(encoding="utf-8")).get("words")
    except FileNotFoundError:
        return set()
    except (OSError, ValueError, AttributeError) as exc:
        _log(f"{book.path / 'app' / 'spelling.json'}: {exc}")
        return set()
    out: set[str] = set()
    counted = {f for forms in WORDS.values() for f in forms.split()}
    for w in words if isinstance(words, list) else []:
        if isinstance(w, str) and w.strip():
            parts = w.lower().split()
            out.add(" ".join(parts))
            if len(parts) > 1:
                out.update(p for p, was in zip(parts, w.split()) if was[0].isupper() and len(p) > 2 and p not in counted)
    return out


def load_settings(book: Book | None) -> dict:
    """Built-in limits, then the human baseline, then style/audit.yaml."""
    cfg = {"limits": {k: v[0] for k, v in DEFAULT_LIMITS.items()}, "word_limits": {}, "allow": set(),
           "extra_phrases": [], "extra_words": [], "names": list(DEFAULT_NAMES), "anchors": list(DEFAULT_ANCHORS),
           "baseline": None, "quotes": "auto"}
    if book is None:
        return cfg
    base_p = book.path / "style" / "audit-baseline.yaml"
    if base_p.is_file():
        base = parse_yaml(read_text(base_p), "style/audit-baseline.yaml") or {}
        cfg["baseline"] = base
        for code, v in (base.get("limits") or {}).items():
            if code in cfg["limits"] and isinstance(v, (int, float)):
                cfg["limits"][code] = v
        for w, rate in (base.get("word_rates") or {}).items():
            if isinstance(rate, (int, float)):
                cfg["word_limits"][w] = max(round(rate * 2.5, 2), 0.5)
    over_p = book.path / "style" / "audit.yaml"
    if over_p.is_file():
        over = parse_yaml(read_text(over_p), "style/audit.yaml") or {}
        if not isinstance(over, dict):
            raise BookError("style/audit.yaml must be a mapping")
        cfg["allow"] = {str(x).lower() for x in as_list(over.get("allow"))}
        cfg["extra_phrases"] = [str(x) for x in as_list(over.get("extra_phrases"))]
        cfg["extra_words"] = [str(x).lower() for x in as_list(over.get("extra_words"))]
        cfg["names"] += [str(x) for x in as_list(over.get("names"))]
        quotes = str(over.get("dialogue_quotes") or "auto").lower()
        if quotes not in ("auto", "double", "single"):
            raise BookError(f"style/audit.yaml dialogue_quotes: {quotes!r} (use auto, double or single)")
        cfg["quotes"] = quotes
        limits = over.get("limits") or {}
        if not isinstance(limits, dict):
            raise BookError("style/audit.yaml `limits` must be a mapping of check code: number")
        for code, v in limits.items():
            code = {"words": "word"}.get(str(code), str(code))
            if not isinstance(v, (int, float)) or isinstance(v, bool):
                raise BookError(f"style/audit.yaml limits.{code}: {v!r} is not a number")
            if code in cfg["limits"]:
                cfg["limits"][code] = v
            elif code.startswith("word:"):
                cfg["word_limits"][code[5:]] = v
            else:
                raise BookError(f"style/audit.yaml limits: unknown check '{code}' (settable: "
                                f"{', '.join(sorted(cfg['limits']))}, word:<word>)")
        for bad in cfg["extra_phrases"]:
            try:
                re.compile(bad)
            except re.error as exc:
                raise BookError(f"style/audit.yaml extra_phrases: bad regex {bad!r}: {exc}") from None
    cfg["allow"] = set(cfg["allow"]) | _own_words(book)
    return cfg


def _canon_name_tokens(book: Book | None) -> set[str]:
    if book is None:
        return set()
    out: set[str] = set()
    for e in book.entities().values():
        for nm in [e.get("name", ""), *as_list(e.get("aliases"))]:
            out.update(t.lower() for t in TOKEN.findall(str(nm)))
    return out


# ---- the checks -------------------------------------------------------------------------------------------------
def _regex_finding(t: Text, tier: int, code: str, label: str, patterns: list[str], limit: float, allow: set[str],
                   source: str | None = None, words: int | None = None) -> Finding:
    src = t.prose if source is None else source
    spans: list[tuple[int, int]] = []
    for pat in patterns:
        for m in re.finditer(pat, src, re.I):
            if allow and set(_tokens(m.group(0))) & allow:
                continue
            if not any(s < m.end() and m.start() < e for s, e in spans):
                spans.append((m.start(), m.end()))
    spans.sort()
    f = Finding(tier, code, label, t.per_1k(len(spans), words), limit, detail=f"{len(spans)} hits")
    f.quotes = _unique(t.where(s, src) for s, _ in spans)[:MAX_QUOTES]
    return f


def _unique(items) -> list[str]:
    seen: dict[str, int] = {}
    for q in items:
        seen[q] = seen.get(q, 0) + 1
    return [q if c == 1 else f"{q} (×{c})" for q, c in seen.items()]


def check_text(t: Text, cfg: dict, *, names: set[str] = frozenset(), target_words: int | None = None,
               tolerance: float = 0.2, previous: list[Text] | None = None) -> list[Finding]:
    L = cfg["limits"]
    allow = cfg["allow"]
    out: list[Finding] = []

    # 1. banned names, then default names and settings
    bad = list(BANNED_RE.finditer(t.prose))
    f = Finding(1, "banned-names", "names the user banned", len(bad), 0, unit="uses",
                detail=", ".join(sorted({m.group(0) for m in bad})))
    f.quotes = _unique(t.where(m.start()) for m in bad)[:MAX_QUOTES]
    out.append(f)
    hits = []
    for nm in cfg["names"]:
        if nm.lower() in names or nm.lower() in allow or BANNED_RE.fullmatch(nm):
            continue  # a canon name the author chose on purpose
        hits += [m.start() for m in re.finditer(rf"\b{re.escape(nm)}\b", t.prose)]
    f = Finding(1, "default-names", "default AI names", len(hits), 0, unit="uses", detail=", ".join(sorted(
        {t.prose[p:p + 12].split()[0].strip(".,;:!?\"'”") for p in hits})))
    f.quotes = _unique(t.where(p) for p in sorted(hits))[:MAX_QUOTES]
    out.append(f)
    anchor = [m.start() for a in cfg["anchors"] if a not in allow
              for m in re.finditer(rf"\b{re.escape(a)}s?\b", t.prose, re.I)]
    f = Finding(1, "default-settings", "default settings (lighthouse, clockmaker...)", len(anchor), None, unit="uses")
    f.quotes = [t.where(p) for p in sorted(anchor)[:MAX_QUOTES]]
    out.append(f)

    # 2-5. stock phrases
    for tier, key in enumerate(["voice", "body", "atmosphere", "filler"], start=2):
        pats = PHRASES[key] + (cfg["extra_phrases"] if key == "filler" else [])
        out.append(_regex_finding(t, tier, f"phrase-{key}", PHRASE_LABELS[key], pats, L[f"phrase-{key}"], allow))

    # 6. over-used words: one finding listing every word over its own limit
    toks = _tokens(t.prose)
    counts: dict[str, int] = {}
    families = {**WORDS, **{w: w for w in cfg["extra_words"]}}
    for fam, forms in families.items():
        if fam in allow:
            continue
        fs = set(forms.split())
        c = sum(1 for tok in toks if tok in fs)
        if c:
            counts[fam] = c
    over = []
    for fam, c in sorted(counts.items(), key=lambda kv: -kv[1]):
        rate = t.per_1k(c)
        lim = cfg["word_limits"].get(fam, L["word"])
        if rate > lim:
            over.append(f"{fam} ×{c} ({_num(rate)}/1k)")
    total_rate = t.per_1k(sum(counts.values()))
    f = Finding(6, "words", "over-used words", len(over), 0, unit="words over their limit",
                detail="; ".join(over[:12]) + (f" (all listed words: {_num(total_rate)}/1k)" if counts else ""))
    f.extra_rate = total_rate  # type: ignore[attr-defined]
    out.append(f)

    # 7. contrast and fragments (narration only for fragments and triads)
    out.append(_regex_finding(t, 7, "contrast", "\"not X but Y\" contrasts", CONTRAST, L["contrast"], allow))
    nots = [s for s in t.narration_sentences if re.match(r"^not\b", s, re.I) and len(s.split()) <= 6]
    f = Finding(7, "not-fragment", "\"Not X.\" fragments", t.per_1k(len(nots)), L["not-fragment"],
                detail=f"{len(nots)} hits")
    f.quotes = nots[:MAX_QUOTES]
    out.append(f)
    frags = [s for s in t.narration_sentences if len(TOKEN.findall(s)) <= 4 and not BOX_LINE.match(s)]
    f = Finding(7, "fragments", "short punch fragments (≤4 words, narration)", t.per_1k(len(frags)), L["fragments"],
                detail=f"{len(frags)} fragments")
    f.quotes = frags[:MAX_QUOTES]
    out.append(f)
    out.append(_regex_finding(t, 7, "triads", "lists of three (narration)", [TRIAD], L["triads"], allow,
                              source=t.narration, words=t.words))

    # 10. density and rhythm
    lens = [len(TOKEN.findall(s)) for s in t.sentences if TOKEN.findall(s)]
    mean = round(statistics.mean(lens), 1) if lens else 0.0
    cv = round(statistics.pstdev(lens) / mean, 2) if lens and mean else 0.0
    out.append(Finding(10, "sentence-mean", "mean sentence length", mean, L["sentence-mean"], unit="words"))
    out.append(Finding(10, "sentence-cv", "sentence-length variety (stdev / mean)", cv, L["sentence-cv"],
                       direction="below", unit=""))
    spp = round(statistics.mean(t.sent_per_par), 2) if t.sent_per_par else 0.0
    long_pars = [(i + 1, n) for i, n in enumerate(t.sent_per_par) if n > 6]
    f = Finding(10, "paragraph-sentences", "sentences per paragraph", spp, L["paragraph-sentences"], unit="",
                detail=f"{len(t.paragraphs)} paragraphs" + (f"; longest: " + ", ".join(
                    f"¶{i} ({n})" for i, n in long_pars[:6]) if long_pars else ""))
    out.append(f)
    semi = [m.start() for m in re.finditer(r"[;:](?=\s)", t.narration)]
    f = Finding(10, "semicolons", "semicolons and colons in narration", t.per_1k(len(semi)), L["semicolons"],
                detail=f"{len(semi)} hits")
    f.quotes = [t.where(p, t.narration) for p in semi[:MAX_QUOTES]]
    out.append(f)
    out.append(_near_repeats(toks, names | allow, L["near-repeats"]))

    # 11. repetition across chapters
    if previous:
        out += _echoes(t, previous, names | allow, L["echo-ngrams"])

    # 12. serial hygiene
    if target_words:
        lo, hi = round(target_words * (1 - tolerance)), round(target_words * (1 + tolerance))
        f = Finding(12, "length", "chapter length", t.words, None, unit="words", detail=f"target {lo}-{hi}")
        f.limit = hi if t.words > hi else lo
        f.direction = "above" if t.words > hi else "below"
        out.append(f)
    for code, label, pat in (("leftovers", "assistant leftovers (\"Here is the chapter\"...)", LEFTOVERS),
                             ("markup", "markdown or HTML in the prose", MARKUP),
                             ("dashes", "em dashes (use a comma or period; a plain hyphen for cut-off speech)", DASHES)):
        ms = [m.start() for m in re.finditer(pat, t.raw, re.I)]
        f = Finding(12, code, label, len(ms), 0, unit="hits")
        f.quotes = [t.where(p, t.raw) for p in ms[:MAX_QUOTES]]
        out.append(f)
    boxes = max(t.boxes_per_scene) if t.boxes_per_scene else 0
    out.append(Finding(12, "boxes-per-scene", "most system/status boxes in one scene", boxes, L["boxes-per-scene"],
                       unit="boxes", detail=f"{sum(t.boxes_per_scene)} boxes in {len(t.boxes_per_scene)} scenes"))
    return out


def _near_repeats(toks: list[str], skip: set[str], limit: float) -> Finding:
    """Content words used 3+ times inside any 250-word window."""
    hits: dict[str, int] = {}
    window = 250
    positions: dict[str, list[int]] = {}
    for i, w in enumerate(toks):
        if len(w) < 4 or w in STOP or w in skip:
            continue
        positions.setdefault(w, []).append(i)
    for w, ps in positions.items():
        best = 0
        j = 0
        for i in range(len(ps)):
            while ps[i] - ps[j] >= window:
                j += 1
            best = max(best, i - j + 1)
        if best >= 3:
            hits[w] = best
    top = sorted(hits.items(), key=lambda kv: -kv[1])
    return Finding(10, "near-repeats", "words used 3+ times within 250 words", len(top), limit, unit="words",
                   detail=", ".join(f"{w} ×{n}" for w, n in top[:15]))


def _grams(t: Text, n: int = 4) -> set[tuple[str, ...]]:
    """Word n-grams inside each sentence (never across a sentence or paragraph break)."""
    out: set[tuple[str, ...]] = set()
    for s in t.sentences:
        toks = _tokens(s)
        out.update(tuple(toks[i:i + n]) for i in range(len(toks) - n + 1))
    return out


OPENINGS = [("waking", r"\b(?:woke|awoke|awakened|eyes (?:snapped|fluttered|opened))\b|\bcame to[.,]"),
            ("weather or time", r"^(?:the )?(?:sun|morning|dawn|dusk|night|rain|wind|snow|moon|sky|darkness)\b"),
            ("dialogue", r"^[\"“「『]|^'(?=[A-Z])")]


def opening_kind(t: Text) -> str:
    first = t.sentences[0] if t.sentences else ""
    for kind, pat in OPENINGS:
        if re.search(pat, first, re.I):
            return kind
    return "other"


def _echoes(t: Text, previous: list[Text], skip: set[str], limit: float) -> list[Finding]:
    mine = _grams(t)
    seen: dict[tuple[str, ...], int] = {}
    for p in previous:
        for g in mine & _grams(p):
            seen[g] = seen.get(g, 0) + 1
    need = 3 if len(previous) >= 5 else 2
    if len(previous) < need:
        return []
    echoes = [g for g, c in seen.items() if c >= need
              and sum(1 for w in g if w not in STOP) >= 2 and not any(w in skip for w in g)]
    echoes.sort(key=lambda g: -seen[g])
    out = [Finding(11, "echo-ngrams", f"4-word phrases also in {need}+ of the last {len(previous)} chapters",
                   len(echoes), limit, unit="phrases",
                   detail="; ".join(f"\"{' '.join(g)}\" ×{seen[g]}" for g in echoes[:10]))]
    kinds = [opening_kind(p) for p in previous[-4:]] + [opening_kind(t)]
    mine_k = kinds[-1]
    same = sum(1 for k in kinds if k == mine_k)
    out.append(Finding(11, "opening-shape", f"chapter opens with {mine_k}", same if mine_k != "other" else 0,
                       2 if mine_k != "other" else None, unit=f"of the last {len(kinds)} openings",
                       detail=" → ".join(kinds)))
    return out


# ---- running it ---------------------------------------------------------------------------------------------------
def audit_chapter(book: Book, n: int, cfg: dict | None = None) -> tuple[Text, list[Finding]]:
    body = book.chapter_body(n)
    if not body:
        raise BookError(f"chapter {n} has no text (chapters/{n:04d}.md)")
    cfg = cfg or load_settings(book)
    t = Text(body, cfg["quotes"])
    window = max(1, int(book.config.get("audit_compare_chapters", 10) or 1))
    prev_ns = [k for k in book.chapter_numbers() if k < n][-window:]
    previous = [Text(book.chapter_body(k), cfg["quotes"]) for k in prev_ns]
    try:
        target = int((book.plan().get(n) or {}).get("words") or book.config.get("words_per_chapter") or 0) or None
    except (TypeError, ValueError):
        target = int(book.config.get("words_per_chapter") or 0) or None
    return t, check_text(t, cfg, names=_canon_name_tokens(book), target_words=target,
                         tolerance=float(book.config.get("length_tolerance", 0.2)), previous=previous)


def audit_file(path: Path, book: Book | None = None) -> tuple[Text, list[Finding]]:
    cfg = load_settings(book)
    t = Text(read_text(path), cfg["quotes"])
    return t, check_text(t, cfg, names=_canon_name_tokens(book))


def summary_numbers(t: Text, findings: list[Finding]) -> dict:
    """The few numbers worth logging per chapter in metrics/chapters.csv."""
    by = {f.code: f for f in findings}
    phrase = sum(by[c].value for c in ("phrase-voice", "phrase-body", "phrase-atmosphere", "phrase-filler") if c in by)
    return {
        "words": t.words,
        "audit_flags": sum(1 for f in findings if f.flagged),
        "phrase_per_1k": round(phrase, 2),
        "word_per_1k": getattr(by.get("words"), "extra_rate", 0.0),
        "contrast_per_1k": by["contrast"].value if "contrast" in by else 0.0,
        "fragment_per_1k": by["fragments"].value if "fragments" in by else 0.0,
        "sentence_cv": by["sentence-cv"].value if "sentence-cv" in by else 0.0,
    }


def render(title: str, t: Text, findings: list[Finding]) -> str:
    flagged = [f for f in findings if f.flagged]
    out = [f"# Prose audit: {title}", "",
           f"{t.words} words, {len(t.paragraphs)} paragraphs, {len(t.sentences)} sentences. "
           f"{len(flagged)} of {len(findings)} checks over their limit.", "",
           "Flags are a diagnosis, not quotas. Fix a flagged pattern where it hurts the scene, keep it where it is "
           "the right choice, and rewrite only the quoted sentences. Tiers 8-9 (narrator-announced significance, "
           "verdicts, signposts, telling after showing) are not checked here: the `craft-judge` agent does them.", "",
           "## Summary", "```"]
    out += [f.line() for f in findings]
    out += ["```", ""]
    if flagged:
        out.append("## Flagged, with quotes")
        for f in flagged:
            out.append(f"### T{f.tier} {f.label}")
            if f.detail:
                out.append(f.detail)
            out += [f"- {q}" for q in f.quotes]
            out.append("")
    quiet = [f for f in findings if not f.flagged and f.quotes]
    if quiet:
        out.append("## Under the limit, worth a glance")
        for f in quiet:
            out.append(f"- T{f.tier} {f.label}: " + " | ".join(q for q in f.quotes[:3]))
    return "\n".join(out).rstrip() + "\n"


def write_report(book: Book, name: str, text: str) -> str:
    book.briefs_dir.mkdir(parents=True, exist_ok=True)
    p = book.briefs_dir / name
    p.write_text(text, encoding="utf-8")
    return book.rel(p)


def as_json(t: Text, findings: list[Finding]) -> str:
    rows = []
    for f in findings:
        d = asdict(f)
        d["flagged"] = f.flagged
        rows.append(d)
    return json.dumps({"words": t.words, "findings": rows}, ensure_ascii=False, indent=1)


# ---- calibration against human-written chapters -----------------------------------------------------------------
def _percentile(values: list[float], q: float) -> float:
    vs = sorted(values)
    if not vs:
        return 0.0
    k = (len(vs) - 1) * q
    lo, hi = math.floor(k), math.ceil(k)
    return round(vs[lo] + (vs[hi] - vs[lo]) * (k - lo), 2)


def calibrate(book: Book, folder: Path) -> tuple[str, dict]:
    files = sorted(p for p in folder.rglob("*") if p.suffix.lower() in (".txt", ".md") and p.is_file())
    if len(files) < 3:
        raise BookError(f"{folder} needs at least 3 .txt or .md chapters of human-written prose (10-20 is better)")
    cfg = load_settings(None)
    cfg["limits"] = {k: v[0] for k, v in DEFAULT_LIMITS.items()}
    per_code: dict[str, list[float]] = {}
    word_counts: dict[str, int] = {}
    total_words = 0
    for p in files:
        t = Text(read_text(p))
        if t.words < 300:
            continue
        total_words += t.words
        for f in check_text(t, cfg):
            if f.code in DEFAULT_LIMITS:
                per_code.setdefault(f.code, []).append(float(f.value))
        toks = _tokens(t.prose)
        for fam, forms in WORDS.items():
            fs = set(forms.split())
            word_counts[fam] = word_counts.get(fam, 0) + sum(1 for tok in toks if tok in fs)
    if not per_code:
        raise BookError(f"no usable chapters in {folder} (each needs 300+ words)")
    limits = {}
    for code, vals in per_code.items():
        direction = DEFAULT_LIMITS[code][1]
        if code not in RATE_CHECKS and direction == "above" and not any(vals):
            continue  # nothing in the human chapters (e.g. no system boxes): keep the built-in limit
        limits[code] = _percentile(vals, 0.9 if direction == "above" else 0.1)
        if code in RATE_CHECKS:
            limits[code] = max(limits[code], 0.2)
    data = {
        "source": str(folder), "files": len(files), "words": total_words,
        "note": "90th percentile of the human chapters (10th for sentence-cv). Re-run to update; edit "
                "style/audit.yaml, not this file, to override.",
        "limits": limits,
        "word_rates": {w: round(c * 1000 / total_words, 3) for w, c in sorted(word_counts.items()) if total_words},
    }
    out = book.path / "style" / "audit-baseline.yaml"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(yaml.safe_dump(data, sort_keys=False, allow_unicode=True), encoding="utf-8")
    return book.rel(out), data
