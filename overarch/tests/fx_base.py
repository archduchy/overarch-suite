"""What the effect tests share: one made-up effect in every file form, a throwaway project, and the tools with their worker in this process."""
import base64
import json
import os
import shutil
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "link/fx")]
from link import folders, fx, pics  # noqa: E402
from link.safe import check  # noqa: E402
import worker as fx_worker  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

assert Path(fx_worker.__file__).parent.name == "fx"
BY = {t.name: t for t in fx.TOOLS}
CHILD = pics.run

NODES = [
    {"id": 1, "parent": 0, "class": "Part", "name": "Core", "props": {"Size": [2, 1, 4]}},
    {"id": 2, "parent": 1, "class": "Attachment", "name": "Low", "props": {"CFrame": {"position": [0, -1, 0.5], "orientation": [0, 90, 0]}}},
    {"id": 4, "parent": 2, "class": "ParticleEmitter", "name": "Smoke puffs", "attributes": {"EmitCount": 12, "EmitDelay": 0.25, "Note": "grüße \"x\"\n"},
     "props": {"Texture": "rbxassetid://111", "Rate": 0, "Lifetime": [0.5, 0.75], "Speed": [1, 2], "SpreadAngle": [180, 25], "Size": [[0, 0.1, 0], [0.4, 1.5, 0.25], [1, 3, 0.5]],
               "Transparency": [[0, 0.2, 0], [1, 1, 0]], "Color": [[0, "#ffffff"], [1, "#404a55"]], "Orientation": "VelocityParallel", "EmissionDirection": "Front", "Acceleration": [0, 2, 0],
               "ZOffset": 0.5, "Drag": 1.5, "RotSpeed": [-90, 90], "LightEmission": 0.25, "Squash": [[0, 0.5, 0], [1, -0.5, 0]]}},
    {"id": 5, "parent": 2, "class": "ParticleEmitter", "name": "Sparks", "attributes": {"EmitDuration": 0.3},
     "props": {"Texture": "rbxassetid://222", "Rate": 40, "Lifetime": [0.4, 0.4], "Speed": [8, 8], "Size": 0.2, "FlipbookLayout": "Grid4x4", "FlipbookMode": "OneShot", "LockedToPart": True, "Enabled": False}},
    {"id": 8, "parent": 2, "class": "PointLight", "name": "Glow", "props": {"Brightness": 4, "Range": 12, "Color": "#ffcc66", "Shadows": True}},
    {"id": 3, "parent": 1, "class": "Attachment", "name": "High", "props": {"CFrame": {"position": [0, 3, 0], "orientation": [10, 20, 30]}}},
    {"id": 6, "parent": 1, "class": "Beam", "name": "Ray", "attributes": {"EmitDelay": 0.1, "EmitDuration": 0.2},
     "props": {"Attachment0": 2, "Attachment1": 3, "Texture": "rbxassetid://333", "Width0": 0.5, "Width1": 1.25, "CurveSize0": 2, "CurveSize1": -1, "FaceCamera": True, "TextureSpeed": 2, "TextureMode": "Wrap",
               "Segments": 20, "Color": [[0, "#ff8800"], [1, "#0088ff"]], "Transparency": [[0, 0, 0], [0.5, 0.5, 0.1], [1, 1, 0]]}},
    {"id": 7, "parent": 1, "class": "Trail", "name": "Tail", "props": {"Attachment0": 2, "Attachment1": 3, "Lifetime": 0.6, "MinLength": 0.05, "WidthScale": [[0, 1, 0], [1, 0, 0]]}},
]


def effect(nodes=None, name="Test"):
    return json.dumps({"format": "overarch-effect-1", "name": name, "nodes": nodes or NODES})


def puff(name, place=(0, 0, 0), attributes=None, **props):
    """The two nodes of one emitter in an attachment."""
    puff.id += 2
    return [{"id": puff.id, "parent": 0, "class": "Attachment", "name": f"at {name}", "props": {"Position": list(place)}},
            {"id": puff.id + 1, "parent": puff.id, "class": "ParticleEmitter", "name": name, "props": {"Texture": f"rbxassetid://{puff.id}00", "Lifetime": [1, 1], "Speed": [0, 0], "Rate": 0, **props},
             "attributes": {"EmitCount": 1} if attributes is None else attributes}]


puff.id = 100


def here(argv, cwd, seconds, feed, cancel=None, env=None, memory=None):
    """The worker without a new Python for every call."""
    return json.dumps(json.loads(json.dumps(fx_worker.answer(json.loads(feed)), default=fx_worker.plain)))


def disc(n=128, colour=(255, 255, 255), sharp=60):
    y, x = np.mgrid[0:n, 0:n] / (n - 1.0)
    a = np.clip((0.9 - np.hypot(x - 0.5, y - 0.5) * 2) * sharp, 0, 1)
    return Image.fromarray(np.dstack([np.full(a.shape, c, np.uint8) for c in colour] + [(a * 255).astype(np.uint8)]), "RGBA")


class Fx(unittest.TestCase):
    longest = 3000

    @classmethod
    def setUpClass(cls):
        pics.run = here
        cls.t = Path(os.path.realpath(tempfile.mkdtemp(prefix="fx-test-")))
        cls.p = cls.t / "project"
        (cls.p / "tex").mkdir(parents=True)
        folders.begin(cls.t / "overarch", cls.p, guarded=([], []))

    @classmethod
    def tearDownClass(cls):
        pics.run = CHILD
        shutil.rmtree(cls.t, ignore_errors=True)

    def put(self, name, data):
        f = self.p / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data) if isinstance(data, bytes) else f.write_text(data, encoding="utf-8", newline="\n")
        return name

    def go(self, tool, **a):
        t = BY[tool]
        check(t.schema, a)
        with folders.listen() as call:
            if not t.changes:
                folders.new_only()
            r = t.fn(None, a, None)
        self.assertEqual({Path(f["path"]) for f in call.files()}, {Path(f) for f in r["data"]["files"]})
        self.assertLessEqual(len(r["text"]), self.longest, r["text"])
        json.dumps(r)
        for f in r["images"] if os.environ.get("PICS_KEEP") else []:
            shutil.copy(f, Path(os.environ["PICS_KEEP"]) / f"{self._testMethodName}-{Path(f).name}")
        return r


def packed(s):
    return zlib.decompress(base64.b85decode(s))


# NODES as Roblox model files, written with lune: its own LZ4 chunks, and the same with ZSTD chunks as Studio writes them.
RBXM_LZ4 = packed(
    'c-oCuO-vg{6n<V7V~jD>U`QxQfu@v7L|`1L5)EGdX(jU$j2bDuWU&W(#d??Qt_ws8*|b&E+<Hh4<dUA#9&*T~Qbnt#mrALGRH^42t6qw#99y;T&F;WDCX|)NJG=YMoA<u=H@<9{tGc<>d+*=oXjc><3;+>0x;|LQt@Pmi4gdK-'
    'mhcyWFyT0AzEoz018v}XU&9jNJ8_m2_;4Nm$~Y#OT85DKHd+g-_hCz_<p@}uVEs6`AYdHd;={DO&SuJ*<1h=PBbB)h=Wz16SQQKTIxm@;;bgU9>2M2~z-MsMA;1l!1!=QlshTcuv8Cn3rFopp`?$XbXiK7NYSvQAtQA@M^Qr=)'
    'zwLqZO$NIE&cKJ)6xdJg!A~FU!5<GZ@Vl;{dT<cB?Gj@l*ztvt@bh@@7D_ZrJ{=1vIz$v^%}siKAC)I`7tYTJbRz+ps(dosM%tYQnIdF_kXLY$^N}wG3EAc$Ep4^pFgwRAP1UuVER-giaWvu}4@@&%-3~w4rR!TI)`2EgEY;CW'
    '!+-g+LK|E}_^8-`TSYuinYw9pNJvM)RqlNrQQ`otM6J{g*Ih;Ma~AKN!j4Ft@6oA>^)bt#PQ$W$I$%n^jnos6T;48#^#VAn=GhdoZmH5MP*r|eR<{XN8}pP!IaVZ!ZF(Lc*ceXU6EIG3oFa{FITeddnTCVtJ|dUG4oLuObxXBv'
    '=4ge{p`mm-4S|R`-m|{2d9%P0;9E+Wa8@9rgp3^_a~q5m4%wp}#;Od7dAVTN8>+>O{B|-4O&G*s@{ID!vuB7VFCBR*=|_%NFY5d>xvCYM(y+Yq{~+|xxCc7EL~!n99yu1PHBZ27batG~LVv>@f7?O4Up$luzIhY*JkyyMvGF9u'
    'cB@+tj{|j(){>mNB7EP56Y^sQ-`555W6G=;4(c^Nk$~%7vP{DZv~FMF2AK|%NROiR^t-1ISx?_qUz92sMM3P{KsKfM^()UN<OtS;Df~B(O)U_Tpx-6&5<GX6JFc7g^8WqI*N+}$63{Y;sttoA2NSHCZ17o}w$vhKjC;re)#5$@'
    ';~sp?v(mOv!)eW8c~UjuA?kVjQT`;v8X^W7XpNz+>a2jVPMF?cmuUq*HD+~fW7Ra*v+A~4afA$s77+NHSP&Pk6bnTBgUEq5andW`{0n7hR$Ig5Dl;-3nHZ;l&d{JG)cDSeCDe7GnJ>ZqA?%fJ1p=hH@(7KxW`3O&R!nMHlBdf6'
    'zU~*mP6);|rEsonuCtzv%G#Pue#l|st=qLd0{o0$v@|RmYJhd=1cxrG4wK<C7#CU}Pt3CE@WOyXp8SYoGMEWjykGI3p9{fMT$6Qi*uXiJg+|OpViMp7Di0a2M2yqEigXS_1JIkzG-8&yNP0FSWY>~j&pGgP;o(XmCTI};t>F0}'
    'A~?xySWGQU7)6~m--S{qd;y>05Sv`W`<z(BTRbQFMn$ztNvRbi2@*;JR)Gk#ejkH|Zm5&sD=$}sjJZI&^fo@GmUqHG=qE{%j;rUXRH_{wkBp22#f}9I83zq;TmhCk;07m|_!|Mr@(UCg;Tj#QTZBlwYl|3J%#n9q8N1@ZG-*+='
    '8_c$4Q9&vGx&*K(6f8S2s*pRoyAN*RsExqT%k_IsH#cj`gAlo_8bv05;(FV*`GtmKczYyEawWB3ZrWa_t~ORa^_fUM;Y?I*f&5a{kayDQO9ZPuK@!>XnvrEj(J9F{eL|7}apN-QWB-tj6+CYe=pCF7i9W;kjEdHn%d0v|(pjm`'
    'Rif42Uf}208UI;9MMDrtAXP1WQ16C4&0A&`rup|qA9s1k`v;Ku52#8Gz5')
RBXM_ZSTD = packed(
    'c-oa$dvHuw82|3wn-_U)B0)qR8fj=F4^$(MjXbE4$I6DN>cq|NNpkJu#@!piG_jg^%~U7!H8C}48*ONdA~S{|)DSJ=QB;|hKdRM^q7RQLw&&c(y2wWD%$;-2-QVw=@BN*dCGb@?et!H4cTm5megM7z;13UflS@qHNqCG^)=4{4'
    '?#IR61)%W)<6(j*vgTSla){C^`R7X$UJRZ^Xn7GG06M&2@RNsFJ5chU{k)=m6ts~QL=_!O&?E6AL5ofZqTqY73Q^#k*@g=3oG2mzOGZ-=IXjRr32TU!IpjP@TN7=JJm(OLxSCqeX$;{I?IX3E$ZfJ*M80x?<!mZE&{$S#oQ@~O'
    'T6i%>OV%OQ&7UZ+b`%;1aJ|9+<InB|@$(#rzLx{jXByx{+Fm&L+Ftl=T@L(eGpGh#<N_CwvPoH!Q-<R)T6;?LW!Wu6uo8R*MQmNfH<0x!SSLb?$MZp2(xCmaPx?RN%hYfp?K2S42*IBars0W6OE4iC7=}>7Ws1O6)r-h!LITIy'
    'xP^!s4YJ??_#rMUKsI)P@0zw<hQNA(6*=B<#Gr$$?MEgz)8Io6Nyo_X+C#<{Q*cM8cqE^<@j@gGF2joD{<00pL<cD?J!5>S_sI^}{xDFx!@ym#UL*|i>xFs9ghfkbT#B{-A3lv)gxy5&L-FeYTKs?w5AhROGs?#v5?H!#@FT7)'
    'V;2yx*R&#eYeF@|9Zs@NBIs;9$<(4V+bQ@;7Z~1}X@vw=PshnQyI&kvx%SJhpEkNj3~zaB33qtLpGm(TTzsj}bgtZaQTV~xy{tb4PYs50G+(S2P%&>oVW3!H7@iE)5(XcU34sp@raFWy9y`B`$80SlyO9D5?coTl!&%1)$YEX('
    'p#$Pv!?B}BF~embLG;Isp7jA_pJ*lCJo|*V$tRN>tl%tSZ7S2GocVMt_G_+;?Xyftu41GJ6p&Z_RkRZaOfb<K#|$i1WEp|SWGy4vhk`Cp)SqBBBO8))A{dth8gi>f)zXC6i2q)yB`$5(LHe@639T6`DdUA(v1i;&^qimPOnEPE'
    'aEx`@=}o&^zc}2u!>Ye^p@cf&qt|cSux6CA=k7T^E^E~<t?zCs%Q$>Jb(j67U);CuabYjD56jy#yW?Eg=8&tg_gs}TGfuAPnBtpod+c}DCN8?HgY^-M%iaOlN~uv-treykN8ReYfbg#2D=Ejw%0pjM_qIo7-3YB@K3R7>qkB+u'
    '=SR18Cd7SXY|+IsFfQ}*h_e@0>SqUdH906oED+cloOCWvS$qMH!?fsOdbu|1<?7;eV%rsP0x}aLhRHx5Novv-!nD+|Rr11*P#tWQ4OwV86MF55Qg<ThZR6^yc-~sXF5v4$bw|ldiFh(p%Nu%CX&f4!nnIwa5$SgET2_33tP@H3'
    'BCZ;VoE?$sgmWO5<U<a52=jUTGDgdcxhXG#BqnZjs!5neO>gP7+Noj|@n$Qsl=Gy^(z1Xl_;sQdpO{8@TqI=$sSqYRZ$)u+_0`o*l36C4$5yA;Rt8F4DHS+e(O8YQXn1N^l(8aWpapVOjrufU881pz2&=r~0Dkg7V+&GarfQi}'
    'cT$kY^bha)bZn=4-`uE9>pxwcH~8!`miE#sCFe`89FP6%1L3@-B3<85lRBt->a067@QJ=gzdk+UBbh{&f)q1J_6g)6wB#o)Jn@vrM5a0cv6cyr8XF2)3boSvW@z=OFb0p4wB$*zQ&4rlFN~z4d*8qImfNpp{<Wxc*6xj)|K4BW'
    'UY)cIs<YnEK{69;oB^q1kBLw8^=lNIY7QK*e#B6icOmF*%pvQ|8GBCOfADsY$?aY~zoA;U+M-WCHTS`#Et{5%DgHP#d&<U0!;M%Pe*92JU6KMP>xrw<S_%qi=&jt-aO`MNj#B7d1|KZlJpEk1=FK5;$?vs0sp&hj6h|ErnWm>j'
    'xq21M6G(PAkkiSiwfQ+bMrrX;CuO|n(h*2Xc~e{4nnwJ14N~gyb}`AuH+U^T>H%e}qXsc=x@1|Rl#1qo>Q~56qO7TwweSs2`Et>#S(s<N@-cl}`Fd57d8|A!O`}JTA!x6cX>$E5<{U-HQ6tte3;VJl^SA}e@f}=E^As&Q1%DTG'
    'Gm1~8UT!k8HWWcCakS-NWfx;CE0ON_g<59ePQa<;k1@WoCLy{|n6`CDFjZJmAi)9@cvg!16_xWJGg{c2')
# One ZSTD frame of its own: 40 times the same words, then 3000 letters of random.seed(3).
ZSTD_TEXT = packed(
    'c-jH51yA}YwJ-f(C=N9(0GfO34Hb|lg&Z46V=X0Hh}<$ZGi@Vc4$&Fj0Mr2303k#~j8GE^ZD>gCIdOI$x$8;ifuUjBD6HP3L1f<_A|tsb(@o4gbC|u72Dh+q1w*mQ9PtR7PAshDXMCA6YNp+k#f%#qHX4V;-+~VYh4dF1I1(zc'
    'Xw5H(W1Nj@n8e9VM>fKuI?u{*<jcH}gUlVH;j0|-%3g#<;s$j=6vAw=cneoB#qnX5Z;7I9=!I&+rrBr2HYF@fxkWIr3)~npfimH^9udM+#Wsr;D0j1Yvk4l7UKo~dX7<3qNr*F1Mf2_L!nv3}%hnYfARu7Y0i11MFoFODH~<jh'
    'kPdS-gvUltVC63<oJ>Nl!9GK9w?B+n6E5K)p*QD2+=4LV^I1Ln+W6FTyM@MDymqMbg|XBrWAe`9M8Y<vL0dmZtqv(p5q>ra{`;|5F%n|5Fnm3g=Y$~!w-_;OnPGi+2wXU3=_fcP#~)IDSqLSY2`k;jq3q1N9eDZt3|D9Ik2Hqi'
    'cN%qYA>L!1$;BnEv1_jd)$t126*kYD!J)E|O-3`tg2WyB*lXA+oDjkiA>kK=%_PerE{jN#DbTwdL6X8PFTx(92;s?mYM68+r;kVFvW3_#5mb-E2%Q!)(!a94U<gY1B#KR*M<v8ybt0t9!a|t2MG=QY*r8R&k4C5!9${jO5Ka0q'
    'yqVmxY8W(L(8l{R-4p(%*DT2RFX#v991ha)l$tuEufp)%?9E~Abcflyabk?>Ze)e#X7~|`FhSZVT+T70>wFI5hOi;|<2leDJJXrqK3{GLA=vYFcN51ZgwkLM5+*nA_#C~Mjd>(UNK8y8qlg+r!Vzk85s_Cy1S<5HFhZLR^o*{L'
    '4o!q0A19vd_rydYL3HXtq!R_v;ck~5$#C>eC(41c<cWsDnUS3^Jme7`;mssSZx>;t-cXMq!Qdlg#+fSX*GJ$?q7teV(H;)DRN)gh)I}^rA2T_OCq4xUT)(QCHq4TlM$$B97nSyOUOCo?11HoOhQoy5Xf9$)Shz-z1dDsnDu=2v'
    'Uzn)59lUiOL1A)PW~Bp5H#CK~3{nYke&0RX54Qv_pNFn6HqS(;W0=<x>d>IBbwhMGRb)mMx`@z9nK=KfVLT4^xQcT>4+=Lt=)s&>6IY028;MpyO-w<8On&4Zfc&Vzm~=`ZG9)r0k|aqwAVNY2K}_}%z}>_C|Nm!u2@R9?t%#CJ'
    'vKR_6QM--IjQBR=4Dxvk)SIYYy&=i~K-CxKFxy#!&y^m)F>i_8#kLU%TEsGLMKGARuKn^*E2>%qW#7^wEh0Wif++O{8NSBBXZ<swT|5~VF4u?a`>4einn}W35gZ7>LwpsDH&8<F$1HdgD6-`u0AsiT|3%S&%9w+J+FHiTlY<K%'
    '5$*M2ANL4c0`UzDigbbV<D#R`S;E07B)}jq>r4XawKGHDAF%4TK<`a)kaZ_=Es;X0s{IsM%|BO>#W%AQ5c3HpyvX{?BB?FQB8j2F6Xap80F;jBVqku7jk#wwdm=`68@`vZZh2xXyf66Vic<rzV74_GIEkC^n^Sz#2IbTOPe9&9'
    'Q^?!5qas|m7XW3q7m}xPl7NJY0eL6@7SpQh127gK<D@vc^q*S1*(!xbY2chC^mO-5`{$V+jd%Ep(<|U*F9yt6hBj=udO5v`MYDvSe9$mUwaRAN4OfEDEEgdl6!~Mbtg2v3Y|dy0rS2$)rY51%5sZPWIaS0uahSIJ(+QejJ{K6F'
    'wRr%(jmxC}`P7!%*1&7n$&P(-WMBnFIYXVKsRGrgVot!`mwV1*pGuEP2a<5SkU3`&jZkVKjB8+_oMkM^{|q%LmF`%S(ut-~Hnin=b}l1F1s3>Ca@MkLyuwUTSnidp*>Y2(*Q=-')
