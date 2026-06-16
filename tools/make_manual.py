#!/usr/bin/env python3
"""Generate the EMBERFALL player's manual as a themed PDF (reportlab)."""
import os
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.platypus import (
    BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, Table, TableStyle,
    PageBreak, HRFlowable, KeepTogether,
)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "EMBERFALL_Manual.pdf")

# ---- palette (matches the game) ----
INK = colors.HexColor("#0c0a08")
PARCH = colors.HexColor("#e7dcc4")
PARCH_DIM = colors.HexColor("#b8ab8d")
GOLD = colors.HexColor("#c8a24a")
GOLD_DK = colors.HexColor("#8a6f33")
EMBER = colors.HexColor("#d97a2b")
BLOOD = colors.HexColor("#8c1f1f")
PANEL = colors.HexColor("#16110b")
LINE = colors.HexColor("#4a3b22")

SERIF = "Times-Roman"
SERIF_B = "Times-Bold"
SERIF_I = "Times-Italic"

styles = getSampleStyleSheet()


def S(name, **kw):
    return ParagraphStyle(name, parent=styles["Normal"], **kw)


title_st = S("t", fontName=SERIF_B, fontSize=44, textColor=GOLD, alignment=TA_CENTER, leading=48, spaceAfter=6)
sub_st = S("s", fontName=SERIF_I, fontSize=14, textColor=PARCH_DIM, alignment=TA_CENTER, leading=18, spaceAfter=2)
h1 = S("h1", fontName=SERIF_B, fontSize=20, textColor=GOLD, leading=24, spaceBefore=18, spaceAfter=6)
h2 = S("h2", fontName=SERIF_B, fontSize=14, textColor=EMBER, leading=18, spaceBefore=12, spaceAfter=4)
body = S("b", fontName=SERIF, fontSize=10.5, textColor=PARCH, leading=15, spaceAfter=6, alignment=TA_LEFT)
body_i = S("bi", fontName=SERIF_I, fontSize=10.5, textColor=PARCH_DIM, leading=15, spaceAfter=6)
small = S("sm", fontName=SERIF, fontSize=9, textColor=PARCH_DIM, leading=12)
cell = S("c", fontName=SERIF, fontSize=9.5, textColor=PARCH, leading=13)
cell_b = S("cb", fontName=SERIF_B, fontSize=9.5, textColor=GOLD, leading=13)


def bg(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(INK)
    canvas.rect(0, 0, letter[0], letter[1], fill=1, stroke=0)
    # subtle ember vignette top
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(1)
    canvas.rect(0.5 * inch, 0.5 * inch, letter[0] - inch, letter[1] - inch, fill=0, stroke=1)
    canvas.setFont(SERIF_I, 8)
    canvas.setFillColor(GOLD_DK)
    canvas.drawCentredString(letter[0] / 2, 0.62 * inch, "E M B E R F A L L   —   keep a small flame")
    if doc.page > 1:
        canvas.drawRightString(letter[0] - 0.7 * inch, 0.62 * inch, str(doc.page))
    canvas.restoreState()


def rule(color=LINE, w=1.0):
    return HRFlowable(width="100%", thickness=w, color=color, spaceBefore=4, spaceAfter=8)


def kv_table(rows, col0=1.7 * inch, col1=4.0 * inch):
    data = [[Paragraph(a, cell_b), Paragraph(b, cell)] for a, b in rows]
    t = Table(data, colWidths=[col0, col1])
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW", (0, 0), (-1, -2), 0.4, LINE),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 2),
    ]))
    return t


def grid_table(header, rows, widths):
    data = [[Paragraph(h, cell_b) for h in header]]
    for r in rows:
        data.append([Paragraph(str(c), cell) for c in r])
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (-1, 0), PANEL),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, GOLD_DK),
        ("LINEBELOW", (0, 1), (-1, -2), 0.3, LINE),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [INK, colors.HexColor("#120e09")]),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ]))
    return t


story = []

# ---------------- COVER ----------------
story.append(Spacer(1, 1.6 * inch))
story.append(Paragraph("EMBERFALL", title_st))
story.append(Paragraph("A Dark Fantasy Tale", sub_st))
story.append(Spacer(1, 0.3 * inch))
story.append(HRFlowable(width="40%", thickness=1.2, color=GOLD_DK, hAlign="CENTER"))
story.append(Spacer(1, 0.5 * inch))
story.append(Paragraph("The Player's Manual", S("pm", fontName=SERIF_I, fontSize=16, textColor=PARCH, alignment=TA_CENTER)))
story.append(Spacer(1, 2.2 * inch))
story.append(Paragraph(
    "The flame went out three weeks ago.", S("cv", fontName=SERIF_I, fontSize=12, textColor=EMBER, alignment=TA_CENTER)))
story.append(PageBreak())

# ---------------- THE WORLD ----------------
story.append(Paragraph("The Tale", h1))
story.append(rule(GOLD_DK))
story.append(Paragraph(
    "A generation ago, the knightly Order of the Ember burned themselves out to seal "
    "<b>Morvane, the Hollow King</b> — a king who tried to cheat death and became its doorway — "
    "beneath the Hollow Crypt. Their seal was a living flame, the <b>Emberheart</b>, kept burning "
    "in the chapel of Emberhollow.", body))
story.append(Paragraph(
    "Three weeks ago, the Emberheart guttered out. Now the Blight creeps outward from the old keep: "
    "crops grey, wolves turn strange, the dead grow restless, and a mist moves through the valleys "
    "that remembers the voices of the lost. You arrive with the first frost — a wanderer with no "
    "past the village cares to ask about. Elder Maren offers you bread and a bed. The chores will "
    "become rescues. The rescues will become a war.", body))
story.append(Paragraph(
    "Your road runs through three acts: <i>The Guttered Flame</i>, <i>Ashes and Mire</i>, and "
    "<i>The Hollow Crown</i> — recovering three ember shards, reforging the lost Emberbrand, and "
    "descending at last into the crypt to face the Hollow King across three desperate phases. "
    "How it ends is for you to decide.", body_i))

story.append(Paragraph("Getting In", h1))
story.append(rule(GOLD_DK))
story.append(Paragraph(
    "From the project folder, start the local server and open the address it prints:", body))
story.append(Paragraph("<font face='Courier'>python3 tools/serve.py 8742</font>  →  "
                        "<font face='Courier'>http://127.0.0.1:8742</font>", small))
story.append(Spacer(1, 6))
story.append(Paragraph(
    "On the title screen choose <b>New Game</b>, name your wanderer, and pick a calling. Click the "
    "world to capture the mouse, and you are in. Press <b>Esc</b> at any time to pause, save, or "
    "adjust settings.", body))

story.append(PageBreak())

# ---------------- CONTROLS ----------------
story.append(Paragraph("Controls", h1))
story.append(rule(GOLD_DK))
story.append(kv_table([
    ("Move", "W · A · S · D"),
    ("Sprint", "Shift — drains stamina; release to recover"),
    ("Dodge roll", "Space — brief invulnerability (i-frames). Costs stamina."),
    ("Light attack", "Left Mouse — tap to chain a three-hit combo"),
    ("Heavy attack", "Hold Left Mouse — slower, heavier, breaks guards"),
    ("Block / Parry", "Hold Right Mouse. A parry in the first 150 ms staggers the foe."),
    ("Abilities 1–4", "Number keys 1 2 3 4 — equip them in the Skills screen"),
    ("Lock on", "Q — toggles the nearest foe; the camera keeps them framed"),
    ("Interact / Talk", "E — speak with folk, open chests, light shrines, read markers"),
    ("Quick heal", "R — drinks your smallest sufficient healing draught"),
    ("Inventory", "I       Map   M       Journal   J       Skills   K"),
    ("Pause", "Esc"),
]))
story.append(Spacer(1, 8))
story.append(Paragraph(
    "<b>Weapons change the rhythm.</b> A bow or staff replaces the melee combo with aimed shots and "
    "bolts — hold to draw a bow, tap to loose a spell. Lock-on lets you strafe and circle while you "
    "keep your eyes on a dangerous foe.", body_i))

# ---------------- CLASSES ----------------
story.append(Paragraph("Callings", h1))
story.append(rule(GOLD_DK))
story.append(grid_table(
    ["Calling", "Strengths", "Starting Art", "For players who…"],
    [
        ["Knight", "Vigour & Strength; heavy armour, steady shield", "Cleave",
         "stand where others break"],
        ["Ranger", "Agility; bow, speed, survival", "Piercing Shot",
         "want distance and patience"],
        ["Mage", "Intellect; staff, fire and frost", "Firebolt",
         "trade frailty for power"],
    ],
    [0.9 * inch, 2.3 * inch, 1.1 * inch, 1.6 * inch]))
story.append(Spacer(1, 8))
story.append(Paragraph(
    "Every level grants attribute points (Vigour, Strength, Agility, Intellect) and a skill point. "
    "Nothing locks you in — a Knight can learn a little sorcery, a Mage can harden their skin. Build "
    "the wanderer you want to be.", body))

story.append(PageBreak())

# ---------------- COMBAT ----------------
story.append(Paragraph("The Art of Survival", h1))
story.append(rule(GOLD_DK))
story.append(Paragraph("Stamina & Mana", h2))
story.append(Paragraph(
    "Sprinting, dodging, attacking, and blocking spend <b>stamina</b>; it returns quickly when you "
    "ease off. Spells and some arts spend <b>mana</b>. Watch both bars — a foe who waits for your "
    "stamina to empty is a foe who has read more battles than you have.", body))
story.append(Paragraph("Dodge, Block, Parry", h2))
story.append(Paragraph(
    "Rolling grants a window of invulnerability; time it to pass through a blow. Holding block soaks "
    "most of a hit but drains stamina. The reward for nerve is the <b>perfect parry</b> — raise your "
    "guard in the last instant before a strike lands and the attacker is staggered, wide open for a "
    "punishing riposte.", body))
story.append(Paragraph("Status Effects", h2))
story.append(kv_table([
    ("Burn", "damage over time — fire arts and the Emberbrand"),
    ("Bleed", "lingering damage from heavy cuts"),
    ("Chill", "slows a foe's movement — frost arts"),
    ("Stun", "halts a foe outright — a perfect parry or a War Cry"),
], col0=1.2 * inch, col1=4.3 * inch))

story.append(Paragraph("Foes of the Blighted Vale", h1))
story.append(rule(GOLD_DK))
story.append(grid_table(
    ["Region", "What hunts there"],
    [
        ["West Road & Thornwood", "Grey wolves (they hunt in packs and flank), direwolves by night"],
        ["The roads after dark", "Wraiths — they phase out of reach, then strike"],
        ["Bandit & cult camps", "Swordsmen, archers who kite, brutes, and shadow-casting cultists"],
        ["The Mirefen", "Bog-horrors risen from the muck"],
        ["Graveyard & Crypt", "Skeletons that will not stay buried"],
        ["Bosses", "The Warden Beast · The Bog Tyrant · Roderic the Red · Morvane, the Hollow King"],
    ],
    [1.9 * inch, 3.7 * inch]))
story.append(Spacer(1, 6))
story.append(Paragraph(
    "Most foes telegraph their heavy blows — a wind-up, a flash, a sound. Learn the tell, and even a "
    "boss becomes a question of patience.", body_i))

story.append(PageBreak())

# ---------------- PROGRESSION ----------------
story.append(Paragraph("Growing Stronger", h1))
story.append(rule(GOLD_DK))
story.append(Paragraph("Skills", h2))
story.append(Paragraph(
    "Three branches answer different prayers: <b>The Blade</b> (steel remembers), <b>Sorcery</b> "
    "(cold fire answers), and <b>Survival</b> (outlast the dark). Spend points to unlock passives "
    "and new arts — War Cry, Whirlwind, Frost Nova, Emberstorm, Mend, Shadowstep — then bind the "
    "arts you favour to keys 1–4.", body))
story.append(Paragraph("Gear & Gold", h2))
story.append(Paragraph(
    "Loot falls from the fallen and waits in chests; quality runs from common grey through fine, "
    "rare, and epic to legendary gold. Equip weapons, helm, chest, legs, and a trinket from the "
    "paper-doll inventory. Sell what you won't carry to Brann the smith or Wren the herbalist, and "
    "spend the coin on something that will keep you breathing.", body))
story.append(Paragraph("Death, Rest & Travel", h2))
story.append(Paragraph(
    "Fall in battle and you wake at the last shrine you kindled, lighter a little gold. Light a "
    "shrine by praying at it (E); once lit, it becomes a fast-travel point on your map. A night's "
    "rest at the inn restores you for a few coins. The game autosaves as you complete quests, and "
    "you may keep up to three saves of your own.", body))

story.append(Paragraph("A Wanderer's Counsel", h1))
story.append(rule(GOLD_DK))
for tip in [
    "Talk to everyone in Emberhollow first — Maren, Brann, Wren, Osric, Edda, Kell, Tam. Quests, "
    "rumours, and a merchant or two are waiting.",
    "Cull the wolves on the west road to prove yourself; it is also the safest place to learn the "
    "rhythm of the blade.",
    "Keep a healing draught or three, and bind a defensive art early. The Mirefen and the Greyspine "
    "do not forgive the unprepared.",
    "Read the gravestones and the old notes. The truth of the Order — and of the Emberheart — is "
    "written in the small things.",
    "Open the map (M) often. The land tells you where you have been and where the embers still "
    "wait to be carried.",
]:
    story.append(Paragraph("•&nbsp;&nbsp;" + tip, body))

story.append(Spacer(1, 0.4 * inch))
story.append(HRFlowable(width="50%", thickness=1.0, color=GOLD_DK, hAlign="CENTER"))
story.append(Spacer(1, 10))
story.append(Paragraph("Carry the flame. The dawn is waiting.",
                       S("end", fontName=SERIF_I, fontSize=13, textColor=EMBER, alignment=TA_CENTER)))


doc = BaseDocTemplate(
    OUT, pagesize=letter,
    leftMargin=0.85 * inch, rightMargin=0.85 * inch,
    topMargin=0.85 * inch, bottomMargin=0.85 * inch,
    title="EMBERFALL — Player's Manual", author="Claude")
frame = Frame(doc.leftMargin, doc.bottomMargin,
              doc.width, doc.height, id="main")
doc.addPageTemplates([PageTemplate(id="all", frames=[frame], onPage=bg)])
doc.build(story)
print("wrote", OUT)
