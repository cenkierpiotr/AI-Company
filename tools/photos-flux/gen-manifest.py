#!/usr/bin/env python3
"""Manifest 1000 syntetycznych portretów: 500 K / 500 M, wiek 22-64, deterministyczny."""
import json, random, sys
N = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
r = random.Random(20261206)
tones = ["very light", "light", "light olive", "medium tan", "brown", "dark brown", "deep dark"]
hair_f = ["long straight black hair", "shoulder-length brown hair", "short blonde bob", "curly dark hair", "auburn wavy hair", "grey pixie cut", "braided hair", "tied-back chestnut hair", "short silver hair", "natural afro hair"]
hair_m = ["short black hair", "short brown hair", "balding with short grey hair", "wavy dark blond hair", "buzz cut", "grey short hair", "curly dark hair", "slicked-back hair", "shaved head", "natural afro hair"]
outfit = ["navy blazer and white shirt", "light grey sweater", "dark suit and tie", "casual knit cardigan", "open-collar shirt", "blouse and thin scarf", "black turtleneck", "polo shirt", "green jacket over a tee", "burgundy blazer"]
bg = ["modern open-plan office", "bright neutral studio wall", "blurred glass meeting room", "warm library background", "light grey backdrop", "blurred city window"]
extra = ["", "", "wearing thin glasses", "light stubble", "freckles", "subtle smile lines", "small earrings", "wearing round glasses"]
rows = []
for i in range(N):
    g = "woman" if i % 2 == 0 else "man"
    age = 22 + (i // 2) % 43
    age = min(64, max(22, age + r.randint(-1, 1))) if r.random() < .3 else age
    h = r.choice(hair_f if g == "woman" else hair_m)
    while age < 45 and any(w in h for w in ("grey", "silver", "balding")): h = r.choice(hair_f if g == "woman" else hair_m)
    e = r.choice(extra)
    if g == "woman" and "stubble" in e: e = ""
    p = (f"professional headshot portrait photo of a fictional {age} year old {g}, {r.choice(tones)} skin, {h}, "
         f"{r.choice(outfit)}, {r.choice(bg)}, soft natural light, natural expression, shoulders up, sharp focus, "
         f"photorealistic, {e}, no text, no watermark").replace(", ,", ",")
    rows.append({"id": f"p{i+1:04d}", "seed": 100001 + i, "gender": "K" if g == "woman" else "M", "age": age, "prompt": p})
json.dump(rows, sys.stdout, ensure_ascii=False, indent=1)
