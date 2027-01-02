"""Unpacks zstd (RFC 8878), for the parts of Roblox binary files: with the module zstandard where this Python has it, else in plain
Python. Only decoding, no dictionaries. Studio writes .rbxl and .rbxm parts as zstd, and Python before 3.14 has no zstd of its own.

    decompress(data, max_out=None, limit=None) -> bytes

max_out: refuse output larger than this (a file that lies about its size, or a bomb).
limit:   stop once this many bytes exist and return them (the caller only wants the start).
Bad data raises ValueError with a short reason; nothing else.
"""
import struct

MAGIC = b"\x28\xb5\x2f\xfd"
BLOCK_MAX = 131072
HARD_MAX = 1 << 30

LL_BASE = list(range(16)) + [16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]
LL_BITS = [0] * 16 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
ML_BASE = list(range(3, 35)) + [35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539]
ML_BITS = [0] * 32 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
LL_DEFAULT = [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1]
ML_DEFAULT = [1, 4, 3, 2, 2, 2, 2, 2, 2] + [1] * 37 + [-1] * 7
OF_DEFAULT = [1, 1, 1, 1, 1, 1, 2, 2, 2] + [1] * 15 + [-1] * 5
OF_MAX_CODE = 31


def _err(text):
    return ValueError("zstd: " + text)


# ------------------------------------------------------------------------ FSE

def fse_table(freqs, log):
    """Decoding table from normalised frequencies: (symbols, bits to read, base of next state), each 1 << log long."""
    size = 1 << log
    symbols, high = [0] * size, size
    counts = list(freqs)
    for s, f in enumerate(freqs):
        if f == -1:
            high -= 1
            if high < 0:
                raise _err("FSE table overflows")
            symbols[high] = s
            counts[s] = 1
    step, mask, pos = (size >> 1) + (size >> 3) + 3, size - 1, 0
    for s, f in enumerate(freqs):
        for _ in range(f if f > 0 else 0):
            symbols[pos] = s
            pos = (pos + step) & mask
            while pos >= high:
                pos = (pos + step) & mask
    if pos != 0:
        raise _err("FSE frequencies do not fill the table")
    nbits, base = [0] * size, [0] * size
    for i in range(size):
        s = symbols[i]
        nxt = counts[s]
        counts[s] = nxt + 1
        nb = log - (nxt.bit_length() - 1)
        nbits[i] = nb
        base[i] = (nxt << nb) - size
    return symbols, nbits, base


def read_fse_header(data, pos, end, max_log, max_symbols):
    """An FSE table description at data[pos:end]. -> (frequencies, accuracy log, position after it)"""
    if pos >= end:
        raise _err("FSE table is cut short")
    acc = int.from_bytes(data[pos:min(end, pos + 300)], "little")      # 300 bytes cover any legal description
    avail = 8 * (min(end, pos + 300) - pos)
    bit = 4
    log = (acc & 15) + 5
    if log > max_log:
        raise _err("FSE accuracy %d is over the limit %d" % (log, max_log))
    remaining, freqs = 1 << log, []
    while remaining > 0 and len(freqs) < max_symbols:
        bits = (remaining + 1).bit_length()
        val = (acc >> bit) & ((1 << bits) - 1)
        lower = (1 << (bits - 1)) - 1
        threshold = (1 << bits) - 1 - (remaining + 1)
        if (val & lower) < threshold:
            bit += bits - 1
            val &= lower
        else:
            bit += bits
            if val > lower:
                val -= threshold
        proba = val - 1
        remaining -= -proba if proba < 0 else proba
        freqs.append(proba)
        if proba == 0:
            while True:
                rep = (acc >> bit) & 3
                bit += 2
                freqs.extend([0] * rep)
                if rep != 3:
                    break
        if bit > avail:
            raise _err("FSE table is cut short")
    if remaining != 0 or len(freqs) > max_symbols:
        raise _err("FSE table does not add up")
    return freqs, log, pos + (bit + 7) // 8


class Back:
    """A bitstream read from its end (the last byte holds a 1 bit that marks where the data stops)."""
    __slots__ = ("data", "idx", "acc", "n", "over")

    def __init__(self, data):
        if not data or data[-1] == 0:
            raise _err("a bitstream is empty or has no end mark")
        self.data = data
        self.idx = len(data) - 1
        self.n = data[-1].bit_length() - 1
        self.acc = data[-1] & ((1 << self.n) - 1)
        self.over = 0                      # bits asked for past the start (they read as 0)

    def read(self, k):
        while self.n < k:
            if self.idx > 0:
                take = self.idx if self.idx < 7 else 7
                self.acc = (self.acc << (8 * take)) | int.from_bytes(self.data[self.idx - take:self.idx], "little")
                self.n += 8 * take
                self.idx -= take
            else:
                pad = k - self.n
                self.acc <<= pad
                self.n += pad
                self.over += pad
        self.n -= k
        v = self.acc >> self.n
        self.acc &= (1 << self.n) - 1
        return v

    def done(self):
        return self.n == 0 and self.idx == 0 and self.over == 0


# -------------------------------------------------------------------- Huffman

def huffman_table(data, pos, end):
    """A Huffman tree description at data[pos:end]. -> ((symbols, bit counts), max bits, position after it)"""
    if pos >= end:
        raise _err("Huffman table is cut short")
    head = data[pos]
    pos += 1
    if head >= 128:
        count = head - 127
        need = (count + 1) // 2
        if pos + need > end:
            raise _err("Huffman weights are cut short")
        weights = []
        for b in data[pos:pos + need]:
            weights.append(b >> 4)
            weights.append(b & 15)
        weights = weights[:count]
        pos += need
    else:
        if head == 0 or pos + head > end:
            raise _err("Huffman weights are cut short")
        stop = pos + head
        freqs, log, pos = read_fse_header(data, pos, stop, 6, 256)
        syms, nbits, base = fse_table(freqs, log)
        r = Back(data[pos:stop])
        s1, s2 = r.read(log), r.read(log)
        weights = []
        while True:
            weights.append(syms[s1])
            s1 = base[s1] + r.read(nbits[s1])
            if r.over:
                weights.append(syms[s2])
                break
            weights.append(syms[s2])
            s2 = base[s2] + r.read(nbits[s2])
            if r.over:
                weights.append(syms[s1])
                break
            if len(weights) > 255:
                raise _err("too many Huffman weights")
        pos = stop
    if len(weights) > 255:
        raise _err("too many Huffman weights")
    total = 0
    for w in weights:
        if w > 11:
            raise _err("a Huffman weight is too large")
        if w:
            total += 1 << (w - 1)
    if total == 0:
        raise _err("Huffman table is empty")
    maxb = total.bit_length()                     # floor(log2(total)) + 1
    left = (1 << maxb) - total
    if left & (left - 1) or maxb > 11:
        raise _err("Huffman weights do not add up")
    weights.append(left.bit_length())             # the last symbol's weight is implied
    size = 1 << maxb
    syms, nbs = bytearray(size), bytearray(size)
    at = 0
    for w in range(1, maxb + 1):                  # lowest weight (longest code) first, symbols in order
        span, nb = 1 << (w - 1), maxb + 1 - w
        for s, sw in enumerate(weights):
            if sw == w:
                syms[at:at + span] = bytes([s]) * span
                nbs[at:at + span] = bytes([nb]) * span
                at += span
    if at != size:
        raise _err("Huffman table is not full")
    return (bytes(syms), bytes(nbs)), maxb, pos


def huffman_stream(data, table, maxb, count, out, strict=True):
    """Decode `count` symbols from one backward Huffman stream onto out."""
    if not data or data[-1] == 0:
        raise _err("a Huffman stream is empty or has no end mark")
    syms, nbs = table
    idx = len(data) - 1
    n = data[-1].bit_length() - 1
    acc = data[-1]
    mask = (1 << maxb) - 1
    append = out.append
    for _ in range(count):
        if n < maxb:
            if idx > 0:
                take = idx if idx < 7 else 7
                acc = ((acc & ((1 << n) - 1)) << (8 * take)) | int.from_bytes(data[idx - take:idx], "little")
                n += 8 * take
                idx -= take
            if n < maxb:                            # the last few bits: read as if zeros followed
                p = (acc << (maxb - n)) & mask
                nb = nbs[p]
                if nb > n:
                    raise _err("a Huffman stream ends early")
                append(syms[p])
                n -= nb
                continue
        p = (acc >> (n - maxb)) & mask
        append(syms[p])
        n -= nbs[p]
    if strict and (n != 0 or idx != 0):
        raise _err("a Huffman stream has bits left over")


def read_literals(data, pos, end, state, want=None):
    """The literals section of a block. -> (literals, position after it). want: this many literals are enough."""
    if pos >= end:
        raise _err("block is cut short")
    b0 = data[pos]
    kind, fmt = b0 & 3, (b0 >> 2) & 3
    if kind < 2:                                   # raw or one repeated byte
        if fmt in (0, 2):
            size, hl = b0 >> 3, 1
        elif fmt == 1:
            size, hl = int.from_bytes(data[pos:pos + 2], "little") >> 4, 2
        else:
            size, hl = int.from_bytes(data[pos:pos + 3], "little") >> 4, 3
        pos += hl
        if size > BLOCK_MAX:
            raise _err("literals larger than a block")
        if kind == 0:
            if pos + size > end:
                raise _err("raw literals are cut short")
            return bytes(data[pos:pos + size]), pos + size
        if pos + 1 > end:
            raise _err("repeated literal is missing")
        return bytes(data[pos:pos + 1]) * size, pos + 1
    hl, nb = ((3, 10), (3, 10), (4, 14), (5, 18))[fmt]
    if pos + hl > end:
        raise _err("literals header is cut short")
    head = int.from_bytes(data[pos:pos + hl], "little") >> 4
    regen, comp = head & ((1 << nb) - 1), head >> nb
    pos += hl
    stop = pos + comp
    if stop > end or regen > BLOCK_MAX:
        raise _err("compressed literals are cut short")
    if kind == 2:
        table, maxb, pos = huffman_table(data, pos, stop)
        state["huf"] = (table, maxb)
    elif state.get("huf") is None:
        raise _err("literals reuse a Huffman table that was never sent")
    else:
        table, maxb = state["huf"]
    out = bytearray()
    if fmt == 0:
        part = want is not None and want < regen
        huffman_stream(bytes(data[pos:stop]), table, maxb, want if part else regen, out, strict=not part)
        return bytes(out), stop
    if pos + 6 > stop:
        raise _err("literal stream sizes are cut short")
    s1, s2, s3 = struct.unpack_from("<HHH", data, pos)
    pos += 6
    if pos + s1 + s2 + s3 >= stop:
        raise _err("literal streams are cut short")
    per = (regen + 3) // 4
    if regen < 3 * per:
        raise _err("literal stream sizes do not add up")
    if want is not None and want <= per:           # the caller only wants the start: it is all in the first stream
        huffman_stream(bytes(data[pos:pos + s1]), table, maxb, min(want, per), out, strict=False)
        return bytes(out), stop
    for size, count in ((s1, per), (s2, per), (s3, per), (stop - pos - s1 - s2 - s3, regen - 3 * per)):
        huffman_stream(bytes(data[pos:pos + size]), table, maxb, count, out)
        pos += size
    return bytes(out), stop


# ------------------------------------------------------------------ sequences

def _seq_table(mode, data, pos, end, default, default_log, max_log, max_symbols, old):
    if mode == 0:
        return default, pos
    if mode == 1:
        if pos >= end:
            raise _err("a sequence table is cut short")
        if data[pos] >= max_symbols:
            raise _err("a sequence code is out of range")
        return ([data[pos]], [0], [0], 0), pos + 1
    if mode == 2:
        freqs, log, pos = read_fse_header(data, pos, end, max_log, max_symbols)
        return fse_table(freqs, log) + (log,), pos
    if old is None:
        raise _err("a block repeats a sequence table that was never sent")
    return old, pos


_DEFAULTS = {}


def _defaults():
    if not _DEFAULTS:
        _DEFAULTS["ll"] = fse_table(LL_DEFAULT, 6) + (6,)
        _DEFAULTS["of"] = fse_table(OF_DEFAULT, 5) + (5,)
        _DEFAULTS["ml"] = fse_table(ML_DEFAULT, 6) + (6,)
    return _DEFAULTS


def decode_block(data, pos, end, out, state, stop_at=None):
    """One compressed block, data[pos:end], appended to out. stop_at: stop once out is this long."""
    start_len = len(out)
    want = None if stop_at is None else max(0, stop_at - start_len)
    lits, pos = read_literals(data, pos, end, state, want)
    if pos >= end:
        raise _err("block has no sequences section")
    b0 = data[pos]
    if b0 == 0:
        nseq, pos = 0, pos + 1
    elif b0 < 128:
        nseq, pos = b0, pos + 1
    elif b0 < 255:
        if pos + 2 > end:
            raise _err("sequence count is cut short")
        nseq, pos = ((b0 - 128) << 8) + data[pos + 1], pos + 2
    else:
        if pos + 3 > end:
            raise _err("sequence count is cut short")
        nseq, pos = data[pos + 1] + (data[pos + 2] << 8) + 0x7F00, pos + 3
    if nseq == 0:
        out += lits
        return
    if pos >= end:
        raise _err("sequence modes are missing")
    modes = data[pos]
    pos += 1
    if modes & 3:
        raise _err("reserved bits are set in a sequences header")
    d = _defaults()
    ll_t, pos = _seq_table(modes >> 6, data, pos, end, d["ll"], 6, 9, 36, state.get("ll"))
    of_t, pos = _seq_table((modes >> 4) & 3, data, pos, end, d["of"], 5, 8, OF_MAX_CODE + 1, state.get("of"))
    ml_t, pos = _seq_table((modes >> 2) & 3, data, pos, end, d["ml"], 6, 9, 53, state.get("ml"))
    state["ll"], state["of"], state["ml"] = ll_t, of_t, ml_t
    ll_sym, ll_nb, ll_base, ll_log = ll_t
    of_sym, of_nb, of_base, of_log = of_t
    ml_sym, ml_nb, ml_base, ml_log = ml_t
    if max(ll_sym) > 35 or max(ml_sym) > 52 or max(of_sym) > OF_MAX_CODE:
        raise _err("a sequence code is out of range")
    bits = bytes(data[pos:end])
    r = Back(bits)
    ll_state, of_state, ml_state = r.read(ll_log), r.read(of_log), r.read(ml_log)
    if r.over:
        raise _err("sequence bitstream is cut short")
    acc, n, idx = r.acc, r.n, r.idx
    rep1, rep2, rep3 = state["rep"]
    lp, last = 0, nseq - 1
    for i in range(nseq):
        ofc, llc, mlc = of_sym[of_state], ll_sym[ll_state], ml_sym[ml_state]
        llb, mlb = LL_BITS[llc], ML_BITS[mlc]
        if i != last:
            lnb, mnb, onb = ll_nb[ll_state], ml_nb[ml_state], of_nb[of_state]
        else:
            lnb = mnb = onb = 0
        need = ofc + mlb + llb + lnb + mnb + onb
        while n < need:
            if idx <= 0:
                raise _err("sequence bitstream ends early")
            take = idx if idx < 8 else 8
            acc = ((acc & ((1 << n) - 1)) << (8 * take)) | int.from_bytes(bits[idx - take:idx], "little")
            n += 8 * take
            idx -= take
        n -= ofc
        ofv = (1 << ofc) + ((acc >> n) & ((1 << ofc) - 1))
        n -= mlb
        ml = ML_BASE[mlc] + ((acc >> n) & ((1 << mlb) - 1))
        n -= llb
        ll = LL_BASE[llc] + ((acc >> n) & ((1 << llb) - 1))
        if i != last:
            n -= lnb
            ll_state = ll_base[ll_state] + ((acc >> n) & ((1 << lnb) - 1))
            n -= mnb
            ml_state = ml_base[ml_state] + ((acc >> n) & ((1 << mnb) - 1))
            n -= onb
            of_state = of_base[of_state] + ((acc >> n) & ((1 << onb) - 1))
        if ofv > 3:
            off = ofv - 3
            rep3, rep2, rep1 = rep2, rep1, off
        else:
            k = ofv - 1 if ll else ofv
            if k == 0:
                off = rep1
            elif k == 1:
                off = rep2
                rep2, rep1 = rep1, off
            elif k == 2:
                off = rep3
                rep3, rep2, rep1 = rep2, rep1, off
            else:
                off = rep1 - 1
                rep3, rep2, rep1 = rep2, rep1, off
        if ll:
            out += lits[lp:lp + ll]
            lp += ll
            if stop_at is not None and len(out) >= stop_at:
                return
            if lp > len(lits):
                raise _err("a sequence wants more literals than the block has")
        size = len(out)
        if off <= 0 or off > size:
            raise _err("a match points before the start of the data")
        begin = size - off
        if ml <= off:
            out += out[begin:begin + ml]
        else:
            pat = bytes(out[begin:])
            out += (pat * (ml // off + 1))[:ml]
        if size + ml - start_len > BLOCK_MAX:
            raise _err("a block unpacks to more than a block may hold")
        if stop_at is not None and size + ml >= stop_at:
            return
    if n != 0 or idx != 0:
        raise _err("sequence bitstream has bits left over")
    out += lits[lp:]
    if len(out) - start_len > BLOCK_MAX:
        raise _err("a block unpacks to more than a block may hold")
    state["rep"] = (rep1, rep2, rep3)


# ---------------------------------------------------------------------- frames

_P1, _P2, _P3, _P4, _P5 = 11400714785074694791, 14029467366897019727, 1609587929392839161, 9650029242287828579, 2870177450012600261
_M = (1 << 64) - 1


def xxh64(data, seed=0):
    """XXH64, the checksum a zstd frame may carry (its low 32 bits)."""
    n = len(data)
    i = n - n % 32

    def rnd(v, x):
        v = (v + x * _P2) & _M
        return (((v << 31) | (v >> 33)) & _M) * _P1 & _M
    if n >= 32:
        v1, v2, v3, v4 = (seed + _P1 + _P2) & _M, (seed + _P2) & _M, seed, (seed - _P1) & _M
        for a, b, c, d in struct.iter_unpack("<4Q", data[:i]):
            v1, v2, v3, v4 = rnd(v1, a), rnd(v2, b), rnd(v3, c), rnd(v4, d)
        h = (((v1 << 1) | (v1 >> 63)) + ((v2 << 7) | (v2 >> 57)) + ((v3 << 12) | (v3 >> 52)) + ((v4 << 18) | (v4 >> 46))) & _M
        for v in (v1, v2, v3, v4):
            h = ((h ^ rnd(0, v)) * _P1 + _P4) & _M
    else:
        h = (seed + _P5) & _M
    h = (h + n) & _M
    while i + 8 <= n:
        h ^= rnd(0, int.from_bytes(data[i:i + 8], "little"))
        h = ((((h << 27) | (h >> 37)) & _M) * _P1 + _P4) & _M
        i += 8
    if i + 4 <= n:
        h ^= int.from_bytes(data[i:i + 4], "little") * _P1 & _M
        h = ((((h << 23) | (h >> 41)) & _M) * _P2 + _P3) & _M
        i += 4
    while i < n:
        h ^= data[i] * _P5 & _M
        h = (((h << 11) | (h >> 53)) & _M) * _P1 & _M
        i += 1
    h ^= h >> 33
    h = h * _P2 & _M
    h ^= h >> 29
    h = h * _P3 & _M
    return h ^ (h >> 32)


def _fast(data, cap, limit):
    """By the module, or None: it is not there, or the frame doesn't say its size, so that a cut one could not be told."""
    try:
        import zstandard
    except ImportError:
        return None
    try:
        size = zstandard.frame_content_size(data)
        if size < 0:
            return None
        if size > cap:
            raise _err("the frame says it unpacks to %d bytes, more than the %d allowed" % (size, cap))
        want = size if limit is None else min(size, limit)
        with zstandard.ZstdDecompressor(max_window_size=1 << 27).stream_reader(data) as r:
            out = r.read(want) if want else b""
            if limit is None and r.read(1):      # reads to the end, where the checksum is looked at
                raise _err("the frame unpacked to more than its header says")
    except zstandard.ZstdError as e:
        raise _err(str(e)[:120]) from None
    if len(out) != want:
        raise _err("the data is cut short or damaged")
    return out


def decompress(data, max_out=None, limit=None, plain=False):
    """plain: without the module, which the tests use."""
    data = bytes(data)
    cap = HARD_MAX if max_out is None else max_out
    if not plain and data[:4] == MAGIC and (out := _fast(data, cap, limit)) is not None:
        return out
    out, pos, total = bytearray(), 0, len(data)
    frames = 0
    try:
        while pos < total:
            if total - pos >= 8 and data[pos + 1:pos + 4] == b"\x2a\x4d\x18" and 0x50 <= data[pos] <= 0x5F:   # skippable frame
                pos += 8 + int.from_bytes(data[pos + 4:pos + 8], "little")
                continue
            if data[pos:pos + 4] != MAGIC:
                if frames:
                    break                        # bytes after the last frame are not ours
                raise _err("no zstd frame here")
            frames += 1
            pos += 4
            if pos >= total:
                raise _err("frame header is cut short")
            fhd = data[pos]
            pos += 1
            if fhd & 8:
                raise _err("reserved bit set in the frame header")
            single, checksum, did_flag, fcs_flag = fhd & 32, fhd & 4, fhd & 3, fhd >> 6
            if not single:
                pos += 1                          # window descriptor: all output is kept, so it is not needed
            did_len = (0, 1, 2, 4)[did_flag]
            if did_len and int.from_bytes(data[pos:pos + did_len], "little"):
                raise _err("the frame needs a dictionary")
            pos += did_len
            fcs_len = (1 if single else 0, 2, 4, 8)[fcs_flag]
            fcs = None
            if fcs_len:
                if pos + fcs_len > total:
                    raise _err("frame header is cut short")
                fcs = int.from_bytes(data[pos:pos + fcs_len], "little") + (256 if fcs_len == 2 else 0)
                pos += fcs_len
                if fcs > cap:
                    raise _err("the frame says it unpacks to %d bytes, more than the %d allowed" % (fcs, cap))
            frame_start = len(out)
            state = {"rep": (1, 4, 8), "huf": None}
            while True:
                if pos + 3 > total:
                    raise _err("a block header is cut short")
                bh = int.from_bytes(data[pos:pos + 3], "little")
                pos += 3
                last, kind, size = bh & 1, (bh >> 1) & 3, bh >> 3
                if kind == 3:
                    raise _err("reserved block type")
                if kind == 1:
                    if pos + 1 > total:
                        raise _err("a block is cut short")
                    if size > BLOCK_MAX or len(out) + size > cap:
                        raise _err("unpacks to more than the %d bytes allowed" % cap)
                    out += data[pos:pos + 1] * size
                    pos += 1
                else:
                    if pos + size > total:
                        raise _err("a block is cut short")
                    if size > BLOCK_MAX:
                        raise _err("a block is larger than a block may be")
                    if kind == 0:
                        out += data[pos:pos + size]
                    else:
                        decode_block(data, pos, pos + size, out, state, limit)
                    pos += size
                if len(out) > cap:
                    raise _err("unpacks to more than the %d bytes allowed" % cap)
                if limit is not None and len(out) >= limit:
                    return bytes(out[:limit])
                if last:
                    break
            if fcs is not None and len(out) - frame_start != fcs:
                raise _err("the frame unpacked to %d bytes, its header says %d" % (len(out) - frame_start, fcs))
            if checksum:
                if pos + 4 > total:
                    raise _err("the checksum is cut short")
                if xxh64(bytes(out[frame_start:])) & 0xFFFFFFFF != int.from_bytes(data[pos:pos + 4], "little"):
                    raise _err("the checksum does not match: the data is damaged")
                pos += 4
    except (IndexError, struct.error):
        raise _err("the data is cut short or damaged")
    if not frames:
        raise _err("no zstd frame here")
    return bytes(out)
