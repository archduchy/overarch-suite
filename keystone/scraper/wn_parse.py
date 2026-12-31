"""HTML parsers for webnovel.com pages (offline: they only read saved HTML).

Ranking rows follow this markup:
  section.g_hr -> rank in i.ff_number, title/link in h3 a, tags in a[href^="/tags/"],
  blurb in p.c_s, last <p> holds score <strong> | genre a[href^="/stories/"] . author <strong>.
Everything is defensive: a missing field becomes "" rather than an error, and the raw HTML
is archived so a parser fix can be re-run with `python scraper.py process <date>`.
"""
import json
import re
import sys
from bs4 import BeautifulSoup

BASE = "https://www.webnovel.com"
ID_RE = re.compile(r"(?:_|/book/|/comic/)(\d{10,})")
BOOK_LINK = "a[href*='/book/'], a[href*='/comic/']"


def soup_of(html):
    return BeautifulSoup(html, "lxml")


def book_id(href):
    m = ID_RE.search(href or "")
    return m.group(1) if m else ""


def abs_url(href):
    if not href:
        return ""
    return href if href.startswith("http") else BASE + href


def txt(node):
    return re.sub(r"\s+", " ", node.get_text(" ", strip=True)) if node else ""


def norm_tag(t):
    """'Action Stories' / 'ACTION' -> 'ACTION' so tags compare across ranking and book pages."""
    t = re.sub(r"\s+Stories$", "", (t or "").strip(), flags=re.I)
    return t.upper()


def count_value(s):
    """'1.5K' -> 1500, '2.3M' -> 2300000, '12,345' -> 12345, '' -> None."""
    if not s:
        return None
    m = re.search(r"([\d][\d,]*\.?\d*)\s*([KMB]?)", s.strip(), re.I)
    if not m:
        return None
    n = float(m.group(1).replace(",", ""))
    n *= {"": 1, "K": 1e3, "M": 1e6, "B": 1e9}[m.group(2).upper()]
    return int(n) if n == int(n) else n


def _row_to_entry(row):
    link = row.select_one("h3 a[href*='/book/'], h3 a[href*='/comic/']") or row.select_one(BOOK_LINK)
    if not link:
        return None
    href = link.get("href", "")
    h3 = row.select_one("h3")
    title = txt(h3) or link.get("title") or txt(link)
    if title.lower() in ("read", "more"):
        title = (row.select_one("img") or {}).get("alt", "") or title
    rank_node = row.select_one("i.ff_number")
    rank_txt = re.sub(r"\D", "", txt(rank_node))
    tags = []
    for a in row.select("a[href^='/tags/']"):
        t = norm_tag(a.get("title") or txt(a))
        if t and t not in tags:
            tags.append(t)
    blurb = txt(row.select_one("p.c_s"))
    ps = row.find_all("p")
    last_p = ps[-1] if ps else None
    strongs = last_p.find_all("strong") if last_p else []
    score_text = author = ""
    genre_a = row.select_one("a[href^='/stories/']")
    if len(strongs) >= 2:
        score_text, author = txt(strongs[0]), txt(strongs[-1])
    elif len(strongs) == 1:
        # novel power boards: <score> <genre> . <author>; best_sellers: <genre> . <author> (no score)
        after_genre = genre_a is not None and last_p is not None and \
            list(last_p.descendants).index(strongs[0]) > list(last_p.descendants).index(genre_a)
        if after_genre:
            author = txt(strongs[0])
        else:
            score_text = txt(strongs[0])
    genre = (genre_a.get("title") or txt(genre_a)) if genre_a else ""
    img = row.select_one("img")
    return {
        "rank": int(rank_txt) if rank_txt else None,
        "book_id": book_id(href),
        "title": title,
        "url": abs_url(href),
        "author": author,
        "genre": genre,
        "tags": tags,
        "blurb": blurb,
        "score_text": score_text,
        "score_value": count_value(score_text),
        "cover": (img.get("src") if img else "") or "",
    }


def parse_ranking(html):
    """One ranking page -> list of entries (rank, title, ids, tags ...)."""
    s = soup_of(html)
    rows = s.select("section.g_hr")
    if not rows:  # fallback: hub-style <li> rows
        rows = [li for li in s.select("li") if li.select_one("i.ff_number") and li.select_one(BOOK_LINK)]
    out = []
    for i, row in enumerate(rows, 1):
        e = _row_to_entry(row)
        if e:
            if e["rank"] is None:
                e["rank"] = i
            out.append(e)
    return out


# Homepage sections worth tracking (heading text -> list of books under it).
HOME_BOOK_SECTIONS = {
    "Weekly Book", "Weekly Featured", "Ranking", "Readers' Picks", "Rising Fictions",
    "Cheering Reads", "New Arrivals", "Potential Starlet", "Top Fanfic Books", "Completed Novel",
}


def parse_home(html):
    """Homepage -> entries tagged with the section heading they appear under."""
    s = soup_of(html)
    section = None
    seen = {}
    out = []
    for node in s.find_all(["h2", "h3", "a"]):
        if node.name in ("h2", "h3"):
            t = txt(node)
            if node.find_parent("a") or node.find_parent("li"):
                continue  # a book title, not a section heading
            if t in HOME_BOOK_SECTIONS:
                section = t
            elif node.find_parent("section") or node.find_parent("div"):
                if len(t) < 40 and t in ("Meet WebNovel", "Popular Tags", "Top Fanfic Tags",
                                         "Original Stories", "Becoming an Author", "Book of Authors"):
                    section = None
            continue
        href = node.get("href", "")
        if section is None or "/book/" not in href:
            continue
        bid = book_id(href)
        if not bid or re.search(r"/(?:book|comic)/[^/]*\d/\d{10,}", href) or bid in seen.setdefault(section, set()):
            continue
        seen[section].add(bid)
        # biggest ancestor that still holds only this one book
        card = node
        while card.parent is not None and card.parent.name not in ("body", "html"):
            ids = {book_id(a.get("href", "")) for a in card.parent.select("a[href*='/book/']")}
            if ids - {bid}:
                break
            card = card.parent
        h3 = card.select_one("h3")
        img = card.select_one("img")
        title = txt(h3) or (img.get("alt") if img else "") or node.get("title", "") or txt(node)
        genre_a = card.select_one("a[href^='/stories/']")
        out.append({
            "section": section,
            "rank": len(seen[section]),
            "book_id": bid,
            "title": title,
            "url": abs_url(href),
            "genre": (genre_a.get("title") or txt(genre_a)) if genre_a else "",
        })
    return out


def _js_to_json(text):
    """Drops the escapes JSON does not know (`\\ `, `\\'`, `\\&`). An escaped backslash is one escape: its second half stays."""
    return re.sub(r'\\(["\\/bfnrtu])|\\', lambda m: m[0] if m[1] else "", text)


def _embedded_book(html):
    """The page embeds `g_data.book= {"bookInfo": {...}}` (JS-escaped JSON). Returns bookInfo or {}."""
    i = html.find("g_data.book=")
    if i < 0:
        return {}
    seg = _js_to_json(html[i + 12:i + 600000])
    try:
        return json.JSONDecoder().raw_decode(seg.lstrip())[0].get("bookInfo", {})
    except ValueError as e:
        print(f"warning: g_data.book could not be read: {e}", file=sys.stderr)
        return {}


def _ms_date(ms):
    import datetime as _dt
    try:
        return _dt.datetime.fromtimestamp(ms / 1000, _dt.timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError, OverflowError, OSError) as e:
        if ms:
            print(f"warning: not a time: {ms!r} ({e})", file=sys.stderr)
        return ""


def parse_book(html):
    """Book page -> flat metrics dict (see METRIC_FIELDS). Novel/fanfic pages embed g_data.book/bookInfo,
    comics embed comicInfo; both also carry bookStatisticsInfo (sub-ratings). Text/ld+json are fallbacks."""
    s = soup_of(html)
    d = {}
    for sc in s.select("script[type='application/ld+json']"):
        try:
            data = json.loads(sc.string or "")
        except ValueError as e:
            print(f"warning: a ld+json block could not be read: {e}", file=sys.stderr)
            continue
        for it in (data if isinstance(data, list) else [data]):
            if isinstance(it, dict) and it.get("@type") == "Book" and it.get("name"):
                d["date_published"] = (it.get("datePublished") or "")[:10]
                d["date_modified"] = (it.get("dateModified") or "")[:10]
    body = txt(s.body) if s.body else ""
    m = re.search(r"([\d,\.]+\s*[KMB]?)\s+Chapters?\s+([\d,\.]+\s*[KMB]?)\s+Views?", body, re.I)
    if m:
        d["chapters"], d["views"] = count_value(m.group(1)), count_value(m.group(2))
    m = re.search(r"(\d\.\d{1,2})\s*\(\s*([\d,\.]+\s*[KMB]?)\s*ratings?\)", body, re.I)
    if m:
        d["rating"], d["rating_count"] = float(m.group(1)), count_value(m.group(2))
    m = re.search(r"\b(Completed|Hiatus)\b(?!\s*Novels?)", body[:3000])
    if m:
        d["status_text"] = m.group(1)
    # channel + genre link: /stories/novel-fantasy-male | /stories/fanfic-tv | /stories/comic-...
    for a in s.select("a[href^='/stories/']"):
        mm = re.match(r"/stories/(novel|fanfic|comic)-([a-z\-]+?)(?:-(male|female))?$", a.get("href", "").split("?")[0])
        if mm:
            d["kind"], d["channel"] = mm.group(1), mm.group(3) or ""
            d["category_slug"] = mm.group(2)
            break
    tags = []
    for a in s.select("a[href^='/tags/']"):
        t = norm_tag(a.get("title") or txt(a))
        if t and t not in tags:
            tags.append(t)
    full = _embedded_full(html)
    bi = full.get("bookInfo") or full.get("comicInfo") or {}
    stats = full.get("bookStatisticsInfo") or (full.get("reviewsPageInfo") or {}).get("bookStatisticsInfo") or {}
    if bi:
        comic = "comicInfo" in full
        d["kind"] = d.get("kind") or ("comic" if comic else "novel")
        d["title"] = bi.get("comicName" if comic else "bookName", "")
        d["sub_title"] = bi.get("bookSubName", "")
        d["author"] = bi.get("authorName", "")
        d["author_id"] = str(bi.get("authorId") or "")
        d["author_user_id"] = str(bi.get("userId") or "")
        d["category"] = bi.get("categoryName", "")
        d["chapters"] = bi.get("totalChapterNum") or bi.get("chapterNum") or d.get("chapters")
        d["views"] = bi.get("pvNum", d.get("views"))
        d["power_rank_pos"] = bi.get("powerRank")
        d["rating"] = bi.get("totalScore") or d.get("rating")
        d["rating_count"] = bi.get("voters") if bi.get("voters") is not None else d.get("rating_count")
        d["published"] = _ms_date(bi.get("publishTime")) or d.get("date_published", "")
        d["last_update"] = _ms_date(bi.get("updateTime")) or d.get("date_modified", "")
        d["age_group"] = bi.get("ageGroup") or ""
        d["action_status"] = bi.get("actionStatus")
        d["translate_mode"] = bi.get("translateMode")
        d["source"] = "Translated" if (bi.get("translateMode") not in (None, -1) or bi.get("translatorItems")) else "Original"
        d["update_frequency"] = (f"{bi.get('updateFrequency')} {bi.get('frequencyUnit', '')}".strip()
                                 if bi.get("updateFrequency") else (bi.get("updateCycle") or ""))
        d["check_level"] = bi.get("checkLevel")
        d["gift_num"] = bi.get("giftNum")
        d["has_privilege"] = bi.get("hasPrivilege")
        d["latest_chapter"] = bi.get("latestChapterName") or ""
        d["blurb"] = (bi.get("description") or "").strip()
        d["first_chapter"] = bi.get("firstChapterName", "")
        fans = bi.get("topFanItems") or []
        d["top_fans"] = len(fans)
        d["top_fans_votes"] = sum(f.get("votingCount", 0) for f in fans if isinstance(f, dict))
        if not tags:
            tags = [norm_tag(t.get("tagName")) for t in bi.get("tagInfos", []) if isinstance(t, dict) and t.get("tagName")]
        d["tag_likes"] = sum(t.get("likeNums", 0) for t in bi.get("tagInfos", []) if isinstance(t, dict))
        bid = bi.get("bookId") or bi.get("comicId")
        if bid:
            d["book_id"] = str(bid)
            d["cover"] = f"https://book-pic.webnovel.com/bookcover/{bid}"
    if stats:
        d["review_count"] = stats.get("totalReviewNum")
        d["rating_writing"] = stats.get("translationQuality")
        d["rating_stability"] = stats.get("updatingStability")
        d["rating_story"] = stats.get("storyDevelopment")
        d["rating_characters"] = stats.get("characterDesign")
        d["rating_world"] = stats.get("worldBackGround")
    d["r18"] = int("R18" in tags or "No One 17" in (d.get("age_group") or ""))
    d["tags"] = tags
    d.pop("date_published", None)
    d.pop("date_modified", None)
    return d


def _embedded_full(html):
    i = html.find("g_data.book=")
    if i < 0:
        return {}
    seg = _js_to_json(html[i + 12:i + 800000])
    try:
        return json.JSONDecoder().raw_decode(seg.lstrip())[0]
    except ValueError as e:
        print(f"warning: g_data.book could not be read: {e}", file=sys.stderr)
        return {}


def parse_browse(html):
    """Browse (/stories/<genre>) and tag (/tags/<tag>) listing pages -> entries in page order (20 per page)."""
    s = soup_of(html)
    out, seen = [], set()
    for a in s.select(BOOK_LINK):
        m = ID_RE.search(a.get("href", ""))
        if not m or m.group(1) in seen:
            continue
        bid = m.group(1)
        card = a.find_parent("div", class_="g_book_item") or a.find_parent("li")
        if card is None:
            continue
        seen.add(bid)
        title = ""
        h = card.select_one("h3")
        if h:
            title = txt(h)
        title = title or a.get("title") or txt(a)
        tags = [norm_tag(t.get("title") or txt(t)) for t in card.select("a[href^='/tags/']")]
        genre = ""
        g = card.select_one("a[href^='/stories/']")
        if g:
            genre = txt(g)
        blurb = max((txt(p) for p in card.select("p") if not p.select_one("a[href^='/tags/'], a[href^='/stories/']")), key=len, default="")
        if len(blurb) < 40 or blurb.startswith("#"):
            blurb = ""
        chap = re.search(r"([\d,]+)\s+Chapters", card.get_text(" ", strip=True))
        out.append({"rank": len(out) + 1, "title": title, "url": "https://www.webnovel.com" + a["href"].split("?")[0],
                    "book_id": bid, "tags": [t for t in tags if t], "genre": genre, "author": "", "blurb": blurb[:300],
                    "score_text": (chap.group(1) + " ch") if chap else "", "score_value": count_value(chap.group(1)) if chap else None})
    return out
