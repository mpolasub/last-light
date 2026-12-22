# Last Light: visual system

**Idea.** A dark studio with one light moving over metal. In a match, the interface is dark glass over the real world. Serious and quiet; nothing cute.

**Colour.** `--void #08090b`, `--light #f4f1ec` (warm white, the only accent). Hue always means something: the four player colours, `--ammo #ffc46b`, `--alarm #ff5a48`. No neon, no gold trim, no glows on interface elements.

**Glass.** Only over the camera or the 3D stage, never on a flat background. Dark tint at 64% so white text stays readable against bright sky. On slow phones it falls back to a solid tint (`.lite`).

**Type.** Mona Sans variable. Wide (118-125%) for the title, room code and verdicts; normal width for everything else. Sentence case.

**Controls.** Pill buttons at least 44px high, one solid white button per screen. Icons are outline SVGs in the page's symbol sheet, 1.6 stroke.

**Match layout.** Always landscape. Fire lower right, Aim lower left, health bottom centre, ammo above Fire, opponents top left. If the page is upright (rotation lock), `#game` is turned 90 degrees; the camera picture is not, because it already lines up with the world.

**Weapon.** Built in code in `public/js/scene.js` from side profiles, lit only by reflections of the softboxes in `lightStudio()`.

**Motion.** The lobby's camera reveal is the one set piece. In a match, motion is feedback only.
