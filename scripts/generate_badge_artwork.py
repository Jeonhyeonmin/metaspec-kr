#!/usr/bin/env python3
"""메타스펙 브랜드 스타일 배지 이미지 생성.

다크 차콜 사각 타일 위에 굵은 지오메트릭 도형 구성과 오렌지 포인트,
좌상단 M 블록 마크, 하단 홀로그램 띠를 얹은 포스터형 이미지.
활동군 30개 x A/B 2종 + 신화 전용 4종 = 64종, 320px WebP.
"""
import base64, io, math, os
from PIL import Image, ImageDraw, ImageFont

S = 640  # 작업 해상도, 저장 시 320으로 축소
BG = (22, 25, 30)        # #16191E
PANEL = (35, 38, 46)     # #23262E
PANEL2 = (29, 32, 38)    # #1D2026
INK = (232, 235, 240)    # #E8EBF0
MUTED = (138, 148, 163)  # #8A94A3
ORANGE = (255, 85, 0)    # #FF5500
LINE = (44, 48, 56)

FONT_PATHS = [
    os.path.expanduser("~/workspace/metaspec-badges-work/src/assets/fonts/Pretendard-Bold.otf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
def font(size):
    for p in FONT_PATHS:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def hologram_band(d, y, h, w=S):
    # 은색 홀로그램: 옅은 무지갯빛 세로 그라데이션 + 빛줄기
    stops = [(214,218,224),(196,208,220),(220,210,216),(204,220,210),(214,218,224)]
    for x in range(w):
        t = x / w * (len(stops) - 1)
        i = min(int(t), len(stops) - 2); f = t - i
        c = tuple(int(stops[i][k] + (stops[i+1][k] - stops[i][k]) * f) for k in range(3))
        d.line([(x, y), (x, y + h)], fill=c)
    # 빛줄기
    for i in range(90):
        x = int(w * 0.62) + i
        if 0 <= x < w:
            a = int(70 * (1 - abs(i - 45) / 45))
            d.line([(x, y), (x - 14, y + h)], fill=(255, 255, 255))

def base(variant, special=False):
    img = Image.new("RGB", (S, S), BG)
    d = ImageDraw.Draw(img, "RGBA")
    # 대각 패널 구성 (A/B 반전)
    if variant == 0:
        d.polygon([(0, S), (S, 140), (S, S)], fill=PANEL2)
        d.polygon([(0, S), (S, 300), (S, S)], fill=PANEL)
    else:
        d.polygon([(0, 140), (0, S), (S, S)], fill=PANEL2)
        d.polygon([(0, 300), (0, S), (S, S)], fill=PANEL)
    if special:
        # 신화 전용: 홀로그램 패널이 타일 상부를 가로지른다
        band = Image.new("RGB", (S, 150), BG)
        bd = ImageDraw.Draw(band)
        hologram_band(bd, 0, 150)
        img.paste(band, (0, 0))
        d = ImageDraw.Draw(img, "RGBA")
        d.rectangle([0, 150, S, 158], fill=ORANGE)
    # 좌상단 M 블록 마크
    my = 176 if special else 44
    d.text((48, my), "M", font=font(64), fill=INK)
    d.rectangle([112, my + 6, 128, my + 34], fill=ORANGE)
    if variant == 1 and not special:
        d.polygon([(S, 0), (S - 150, 0), (S, 150)], fill=(58, 64, 74))
    # 하단 홀로그램 띠
    hologram_band(d, S - 34, 34)
    d.rectangle([0, S - 40, S, S - 34], fill=ORANGE)
    return img, d

# ── 픽토그램: 굵은 채움 도형, 중심 (320, 330), 반경 약 150 ──
CX, CY = 320, 336
def poly(d, pts, fill=INK): d.polygon(pts, fill=fill)
def rect(d, box, fill=INK): d.rectangle(box, fill=fill)
def circ(d, cx, cy, r, fill=INK): d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=fill)
def ring(d, cx, cy, r, wdt, fill=INK): d.ellipse([cx-r, cy-r, cx+r, cy+r], outline=fill, width=wdt)

def p_rocket(d, v):
    poly(d, [(CX, CY-170), (CX+78, CY+40), (CX+40, CY+40), (CX+40, CY+110), (CX-40, CY+110), (CX-40, CY+40), (CX-78, CY+40)])
    circ(d, CX, CY-40, 34, ORANGE)
    poly(d, [(CX-78, CY+40), (CX-140, CY+150), (CX-40, CY+110)], MUTED)
    poly(d, [(CX+78, CY+40), (CX+140, CY+150), (CX+40, CY+110)], MUTED)
    poly(d, [(CX-26, CY+128), (CX+26, CY+128), (CX, CY+196)], ORANGE)

def p_pen(d, v):
    poly(d, [(CX+130, CY-150), (CX+180, CY-100), (CX-40, CY+120), (CX-110, CY+150), (CX-80, CY+80)])
    poly(d, [(CX-80, CY+80), (CX-40, CY+120), (CX-110, CY+150)], ORANGE)
    rect(d, [CX-160, CY+168, CX+160, CY+186], MUTED)

def p_typewriter(d, v):
    rect(d, [CX-150, CY-40, CX+150, CY+130])
    rect(d, [CX-110, CY-170, CX+110, CY-40], MUTED)
    for r in range(3):
        for c in range(6):
            circ(d, CX-105+c*42, CY+6+r*42, 13, BG)
    rect(d, [CX-70, CY+92, CX+70, CY+112], ORANGE)

def p_scroll(d, v):
    rect(d, [CX-110, CY-150, CX+110, CY+150])
    circ(d, CX-110, CY-150, 34, MUTED); circ(d, CX+110, CY+150, 34, MUTED)
    for i in range(4):
        rect(d, [CX-72, CY-92+i*56, CX+72-(30 if i == 3 else 0), CY-70+i*56], BG if i else ORANGE)

def p_book(d, v):
    poly(d, [(CX, CY-120), (CX-150, CY-160), (CX-150, CY+140), (CX, CY+100)])
    poly(d, [(CX, CY-120), (CX+150, CY-160), (CX+150, CY+140), (CX, CY+100)], MUTED)
    rect(d, [CX-8, CY-120, CX+8, CY+100], BG)
    rect(d, [CX-118, CY-96, CX-36, CY-76], BG); rect(d, [CX+36, CY-96, CX+118, CY-76], ORANGE)

def p_calendar(d, v):
    rect(d, [CX-150, CY-120, CX+150, CY+150])
    rect(d, [CX-150, CY-120, CX+150, CY-40], ORANGE)
    rect(d, [CX-96, CY-168, CX-64, CY-96], MUTED); rect(d, [CX+64, CY-168, CX+96, CY-96], MUTED)
    for r in range(3):
        for c in range(4):
            rect(d, [CX-116+c*64, CY-6+r*52, CX-84+c*64, CY+26+r*52], BG)

def p_lantern(d, v):
    rect(d, [CX-60, CY-180, CX+60, CY-140], MUTED)
    poly(d, [(CX-110, CY-140), (CX+110, CY-140), (CX+84, CY+120), (CX-84, CY+120)])
    circ(d, CX, CY-10, 52, ORANGE)
    rect(d, [CX-84, CY+120, CX+84, CY+152], MUTED)
    rect(d, [CX-8, CY+152, CX+8, CY+196], ORANGE)

def p_gift(d, v):
    rect(d, [CX-140, CY-40, CX+140, CY+160])
    rect(d, [CX-158, CY-110, CX+158, CY-40], MUTED)
    rect(d, [CX-24, CY-110, CX+24, CY+160], ORANGE)
    ring(d, CX-52, CY-150, 40, 22, ORANGE); ring(d, CX+52, CY-150, 40, 22, ORANGE)

def p_chat(d, v):
    rect(d, [CX-160, CY-130, CX+160, CY+80])
    poly(d, [(CX-90, CY+80), (CX-90, CY+170), (CX+10, CY+80)])
    for i in range(3):
        circ(d, CX-72+i*72, CY-25, 22, BG if i < 2 else ORANGE)

def p_reply(d, v):
    # 왼쪽을 향한 굵은 답글 화살표
    poly(d, [(CX-170, CY-40), (CX-40, CY-170), (CX-40, CY-90), (CX+150, CY-90),
             (CX+150, CY+70), (CX-40, CY+70), (CX-40, CY+150)])
    rect(d, [CX-40, CY+150, CX+150, CY+172], ORANGE)

def p_users(d, v):
    circ(d, CX+110, CY-56, 54, MUTED)
    poly(d, [(CX+22, CY+170), (CX+40, CY+52), (CX+180, CY+52), (CX+198, CY+170)], MUTED)
    circ(d, CX-76, CY-84, 72)
    poly(d, [(CX-196, CY+170), (CX-172, CY+30), (CX+20, CY+30), (CX+44, CY+170)])
    circ(d, CX-76, CY-84, 24, ORANGE)

def p_megaphone(d, v):
    poly(d, [(CX-150, CY-50), (CX+90, CY-160), (CX+90, CY+90), (CX-150, CY+30)])
    rect(d, [CX+90, CY-160, CX+130, CY+90], ORANGE)
    poly(d, [(CX-110, CY+30), (CX-40, CY+30), (CX-20, CY+170), (CX-90, CY+170)], MUTED)
    for i, r in enumerate((44, 84, 124)):
        d.arc([CX+130-r, CY-35-r, CX+130+r, CY-35+r], -55, 55, fill=MUTED, width=20)

def p_mail(d, v):
    rect(d, [CX-170, CY-110, CX+170, CY+130])
    poly(d, [(CX-170, CY-110), (CX+170, CY-110), (CX, CY+30)], MUTED)
    circ(d, CX, CY+58, 26, ORANGE)

def p_send(d, v):
    poly(d, [(CX+180, CY-160), (CX-170, CY+10), (CX-40, CY+50), (CX-10, CY+180), (CX+50, CY+70)])
    poly(d, [(CX+180, CY-160), (CX-40, CY+50), (CX+50, CY+70)], MUTED)
    circ(d, CX+180, CY-160, 16, ORANGE)

def p_inbox(d, v):
    poly(d, [(CX-170, CY+40), (CX-110, CY-140), (CX+110, CY-140), (CX+170, CY+40), (CX+170, CY+150), (CX-170, CY+150)])
    rect(d, [CX-70, CY+40, CX+70, CY+84], BG)
    rect(d, [CX-70, CY-96, CX+70, CY-40], ORANGE)

def p_heart(d, v):
    circ(d, CX-72, CY-60, 78); circ(d, CX+72, CY-60, 78)
    poly(d, [(CX-146, CY-30), (CX+146, CY-30), (CX, CY+180)])
    circ(d, CX-72, CY-60, 26, ORANGE)

def p_thumb(d, v):
    rect(d, [CX-150, CY-10, CX-60, CY+170], MUTED)
    poly(d, [(CX-40, CY+170), (CX-40, CY-30), (CX+30, CY-160), (CX+96, CY-160), (CX+80, CY-40), (CX+160, CY-40), (CX+130, CY+170)])
    rect(d, [CX-150, CY-10, CX-60, CY+30], ORANGE)

def p_eye(d, v):
    poly(d, [(CX-190, CY), (CX-80, CY-110), (CX+80, CY-110), (CX+190, CY), (CX+80, CY+110), (CX-80, CY+110)])
    circ(d, CX, CY, 62, BG); circ(d, CX, CY, 30, ORANGE)

def p_star(d, v):
    pts = []
    for i in range(10):
        r = 180 if i % 2 == 0 else 76
        a = -math.pi/2 + i * math.pi/5
        pts.append((CX + r*math.cos(a), CY + r*math.sin(a)))
    poly(d, pts)
    circ(d, CX, CY, 30, ORANGE)

def p_chart(d, v):
    rect(d, [CX-170, CY+150, CX+180, CY+172], MUTED)
    heights = [80, 140, 110, 210]
    for i, h in enumerate(heights):
        rect(d, [CX-150+i*84, CY+150-h, CX-96+i*84, CY+150], ORANGE if i == 3 else INK)
    poly(d, [(CX-150, CY-10), (CX-40, CY-70), (CX+40, CY-30), (CX+150, CY-140), (CX+150, CY-90), (CX+52, CY+6), (CX-36, CY-34), (CX-150, CY+30)], MUTED)

def p_flame(d, v):
    poly(d, [(CX, CY-190), (CX+60, CY-60), (CX+130, CY-90), (CX+110, CY+60), (CX+60, CY+150), (CX-60, CY+150), (CX-120, CY+50), (CX-90, CY-70), (CX-40, CY-30)])
    poly(d, [(CX, CY-30), (CX+52, CY+50), (CX+30, CY+130), (CX-30, CY+130), (CX-52, CY+50)], ORANGE)

def p_crown(d, v):
    poly(d, [(CX-170, CY+110), (CX-170, CY-90), (CX-60, CY+10), (CX, CY-150), (CX+60, CY+10), (CX+170, CY-90), (CX+170, CY+110)])
    rect(d, [CX-170, CY+110, CX+170, CY+158], MUTED)
    circ(d, CX, CY+52, 30, ORANGE); circ(d, CX-110, CY+52, 20, BG); circ(d, CX+110, CY+52, 20, BG)

def p_compass(d, v):
    ring(d, CX, CY, 170, 34)
    poly(d, [(CX, CY-130), (CX+44, CY+44), (CX-44, CY-44)], ORANGE)
    poly(d, [(CX, CY+130), (CX-44, CY-44), (CX+44, CY+44)], MUTED)
    circ(d, CX, CY, 22, INK)

def p_gamepad(d, v):
    # 게임패드 실루엣: 넓은 몸통에서 좌우 그립이 아래로 꺾여 내려간다.
    # 알약 형태가 되지 않게 상단은 완만하게, 그립 끝은 둥글게 마감한다.
    body = [
        (CX-150, CY-96), (CX+150, CY-96),          # 상단
        (CX+196, CY-52), (CX+214, CY+58),          # 오른쪽 측면
        (CX+198, CY+138), (CX+150, CY+158),        # 오른쪽 그립 끝
        (CX+104, CY+118), (CX+62, CY+78),          # 그립 안쪽
        (CX-62, CY+78), (CX-104, CY+118),          # 하단 중앙
        (CX-150, CY+158), (CX-198, CY+138),        # 왼쪽 그립 끝
        (CX-214, CY+58), (CX-196, CY-52),          # 왼쪽 측면
    ]
    poly(d, body)
    # 그립 음영으로 입체감을 준다
    poly(d, [(CX+150, CY-96), (CX+196, CY-52), (CX+214, CY+58), (CX+198, CY+138),
             (CX+150, CY+158), (CX+104, CY+118), (CX+118, CY-20)], MUTED)
    poly(d, [(CX-150, CY-96), (CX-196, CY-52), (CX-214, CY+58), (CX-198, CY+138),
             (CX-150, CY+158), (CX-104, CY+118), (CX-118, CY-20)], MUTED)
    # 십자키 (왼쪽)
    dx, dy = CX-112, CY-6
    rect(d, [dx-17, dy-52, dx+17, dy+52], BG)
    rect(d, [dx-52, dy-17, dx+52, dy+17], BG)
    circ(d, dx, dy, 10, MUTED)
    # 액션 버튼 4개 다이아몬드 배치 (오른쪽), 위쪽만 오렌지
    bx, by = CX+112, CY-6
    circ(d, bx, by-54, 23, ORANGE)
    circ(d, bx+54, by, 23, BG)
    circ(d, bx, by+54, 23, BG)
    circ(d, bx-54, by, 23, BG)
    # 중앙 스타트 버튼
    rect(d, [CX-26, CY-34, CX+26, CY-18], BG)
    circ(d, CX, CY+22, 13, ORANGE)

def p_profile(d, v):
    circ(d, CX, CY-80, 84)
    poly(d, [(CX-150, CY+180), (CX-118, CY+52), (CX+118, CY+52), (CX+150, CY+180)])
    rect(d, [CX+96, CY-164, CX+132, CY-92], ORANGE)

def p_layers(d, v):
    for i, col in enumerate((MUTED, INK, ORANGE)):
        y = CY - 130 + i * 96
        poly(d, [(CX, y), (CX+180, y+62), (CX, y+124), (CX-180, y+62)], col)

def p_image(d, v):
    rect(d, [CX-170, CY-140, CX+170, CY+140])
    circ(d, CX-92, CY-66, 36, ORANGE)
    poly(d, [(CX-170, CY+140), (CX-40, CY-10), (CX+50, CY+80), (CX+110, CY+20), (CX+170, CY+90), (CX+170, CY+140)], BG)

def p_shield(d, v):
    poly(d, [(CX, CY-180), (CX+150, CY-120), (CX+150, CY+30), (CX, CY+190), (CX-150, CY+30), (CX-150, CY-120)])
    poly(d, [(CX, CY-180), (CX+150, CY-120), (CX+150, CY+30), (CX, CY+190)], MUTED)
    rect(d, [CX-16, CY-96, CX+16, CY+80], ORANGE)

def p_coin(d, v):
    circ(d, CX, CY, 170, MUTED); circ(d, CX, CY, 140)
    d.text((CX, CY), "M", font=font(190), fill=BG, anchor="mm")
    rect(d, [CX+96, CY-150, CX+128, CY-82], ORANGE)

def p_trophy(d, v):
    poly(d, [(CX-120, CY-170), (CX+120, CY-170), (CX+96, CY+10), (CX-96, CY+10)])
    d.arc([CX-196, CY-170, CX-60, CY-20], 90, 270, fill=MUTED, width=30)
    d.arc([CX+60, CY-170, CX+196, CY-20], -90, 90, fill=MUTED, width=30)
    rect(d, [CX-30, CY+10, CX+30, CY+100], MUTED)
    rect(d, [CX-110, CY+100, CX+110, CY+150])
    circ(d, CX, CY-84, 36, ORANGE)

PICTOGRAMS = {
    'rocket': p_rocket, 'pen': p_pen, 'typewriter': p_typewriter, 'scroll': p_scroll,
    'book': p_book, 'calendar': p_calendar, 'lantern': p_lantern, 'gift': p_gift,
    'chat': p_chat, 'reply': p_reply, 'users': p_users, 'megaphone': p_megaphone,
    'mail': p_mail, 'send': p_send, 'inbox': p_inbox, 'heart': p_heart,
    'thumb': p_thumb, 'eye': p_eye, 'star': p_star, 'chart': p_chart,
    'flame': p_flame, 'crown': p_crown, 'compass': p_compass, 'gamepad': p_gamepad,
    'profile': p_profile, 'layers': p_layers, 'image': p_image, 'shield': p_shield,
    'coin': p_coin, 'trophy': p_trophy,
}
SPECIALS = ['crown', 'flame', 'trophy', 'lantern']

def render(name, variant, special=False):
    img, d = base(variant, special)
    # 도형은 별도 레이어에 그려 축소한 뒤 중앙에 얹는다. 프레임 경계와
    # 상단 홀로그램 패널·하단 띠에 닿지 않게 사방 여백을 보장한다.
    overlay = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    PICTOGRAMS[name](ImageDraw.Draw(overlay, "RGBA"), variant)
    scale = 0.80 if special else 0.88
    size = int(S * scale)
    overlay = overlay.resize((size, size), Image.LANCZOS)
    cy = CY + 62 if special else CY + 6
    img.paste(overlay, (CX - size // 2, cy - int(CY * scale)), overlay)
    return img.resize((320, 320), Image.LANCZOS)

def main():
    out = {}
    for name in PICTOGRAMS:
        for v, suffix in enumerate(('a', 'b')):
            out[f"{name}-{suffix}"] = render(name, v)
    for name in SPECIALS:
        out[f"special-{name}"] = render(name, 0, special=True)
    # WebP 인코딩 + base64 데이터 파일
    lines = [
        "// 배지 이미지 64종(WebP 320px) 원본 데이터. 메타스펙 브랜드 스타일",
        "// (다크 차콜 타일, 지오메트릭 도형, 오렌지 포인트, 홀로그램 띠)로",
        "// scripts/generate_badge_artwork.py가 생성한다. GitHub 커넥터가 바이너리",
        "// 파일을 올리지 못해 base64 텍스트로 보관하고, functions/badges-art가",
        "// 이미지로 디코딩해 내보낸다.",
        "export const BADGE_ARTWORK_DATA: Record<string, string> = {",
    ]
    total = 0
    for key in sorted(out):
        buf = io.BytesIO()
        out[key].save(buf, "WEBP", quality=88)
        data = base64.b64encode(buf.getvalue()).decode()
        total += len(buf.getvalue())
        chunks = [data[i:i+100] for i in range(0, len(data), 100)]
        lines.append(f"  '{key}':")
        lines.append("    " + " +\n    ".join(f"'{c}'" for c in chunks) + ",")
    lines.append("};")
    dest = os.path.expanduser("~/workspace/metaspec-badges-work/src/lib/badge-artwork-data.ts")
    with open(dest, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"{len(out)}종, 총 {total/1024:.0f}KB -> {dest}")
    # 시트
    cols, cell, label_h = 8, 176, 34
    rows = (len(out) + cols - 1) // cols
    sheet = Image.new("RGB", (cols*cell+24, rows*(cell+label_h)+110), (242, 244, 247))
    sd = ImageDraw.Draw(sheet)
    sd.text((24, 28), "METASPEC BADGE", font=font(40), fill=(22, 25, 30))
    sd.rectangle([404, 34, 420, 62], fill=ORANGE)
    sd.text((24, 78), "다크 차콜 타일 · 지오메트릭 도형 · 오렌지 포인트 · 홀로그램 띠", font=font(20), fill=(90, 98, 110))
    for i, key in enumerate(sorted(out)):
        x = 12 + (i % cols) * cell; y = 110 + (i // cols) * (cell + label_h)
        sheet.paste(out[key].resize((cell-16, cell-16), Image.LANCZOS), (x+8, y))
        sd.text((x+8, y+cell-12), key, font=font(17), fill=(60, 66, 76))
    sheet_path = os.path.expanduser("~/workspace/your_files/metaspec-badge-sheet-v6.png")
    sheet.save(sheet_path)
    print(sheet_path, sheet.size)

if __name__ == "__main__":
    main()
