# Lays captured frames out as contact sheets for sheet.cjs (rule 4, RULES.md). It only draws: which frame goes where is
# decided by sheet.cjs and handed over in a job file.
#
#   python -I -X utf8 tools/sheet_tile.py <job.json>      -> {"sheets":[{"file":"...","width":1600,"height":1542}]}
#
# job.json: { "font_px": 20, "label_h": 32, "quality": 85, "separators": true,
#             "sheets": [ { "file": "sheet_01.jpg", "width": 1600, "height": 1542,
#                           "tiles": [ { "src": "frame.jpg", "x": 0, "y": 0, "w": 400, "h": 225,
#                                        "left": "h_ride", "right": "1:23.4", "band": 0 } ] } ] }
# Each tile is the frame scaled to w x h with a label band of label_h under it: the shot's id on the left, the film time on
# the right. band 0 or 1 alternates the band's grey from one shot to the next, so the tiles of a shot read as a group.
import json
import sys

from PIL import Image, ImageDraw, ImageFont

PAPER = (17, 17, 17)
BANDS = [(30, 30, 30), (52, 52, 52)]
INK = (245, 245, 245)
INK_TIME = (205, 205, 205)
LINE = (70, 70, 70)
FONTS = ["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf", "arial.ttf", "DejaVuSans.ttf"]


def label_font(size):
    for name in FONTS:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def fit(draw, text, font, room):
    """The text, cut with two dots when it is wider than the room it has."""
    if draw.textlength(text, font=font) <= room:
        return text
    while len(text) > 1 and draw.textlength(text + "..", font=font) > room:
        text = text[:-1]
    return text + ".."


def draw_sheet(sheet, job, font):
    page = Image.new("RGB", (sheet["width"], sheet["height"]), PAPER)
    draw = ImageDraw.Draw(page)
    label_h = job["label_h"]
    for tile in sheet["tiles"]:
        x, y, w, h = tile["x"], tile["y"], tile["w"], tile["h"]
        with Image.open(tile["src"]) as frame:
            picture = frame.convert("RGB").resize((w, h), Image.LANCZOS)
        page.paste(picture, (x, y))
        draw.rectangle([x, y + h, x + w - 1, y + h + label_h - 1], fill=BANDS[tile.get("band", 0) % 2])
        middle = y + h + label_h // 2
        right = tile.get("right", "")
        right_w = draw.textlength(right, font=font)
        draw.text((x + w - 10, middle), right, font=font, fill=INK_TIME, anchor="rm")
        left = fit(draw, tile.get("left", ""), font, w - 20 - right_w - 14)
        draw.text((x + 10, middle), left, font=font, fill=INK, anchor="lm")
        if job.get("separators") and x > 0:
            draw.line([x, y, x, y + h + label_h - 1], fill=LINE, width=1)
    page.save(sheet["file"], "JPEG", quality=job.get("quality", 85), optimize=True)
    return {"file": sheet["file"], "width": page.width, "height": page.height}


def main():
    if len(sys.argv) != 2:
        sys.stderr.write("usage: sheet_tile.py <job.json>\n")
        return 1
    with open(sys.argv[1], encoding="utf-8") as f:
        job = json.load(f)
    font = label_font(job["font_px"])
    done = [draw_sheet(sheet, job, font) for sheet in job["sheets"]]
    sys.stdout.write(json.dumps({"sheets": done}) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
