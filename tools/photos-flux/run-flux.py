#!/usr/bin/env python3
"""Runner Flux 2 Klein 4B (Wan2GP) na serwerze testowym. Wznawialny (pomija gotowe), guard godzinowy
06:55-18:50 Europe/Warsaw (kod 75 = pauza, plik DONE = koniec), SIGTERM bezpieczny, flock przez wrapper."""
import json, os, re, signal, subprocess, sys, glob, shutil
from datetime import datetime
from zoneinfo import ZoneInfo
W = os.environ.get("WAN2GP_DIR", "./Wan2GP"); PY = os.environ.get("WAN2GP_PY", "python3")
ROOT = os.path.expanduser(os.environ.get("ROOT", "~/acos-photos")); OUT = f"{ROOT}/out"; STATUS = f"{ROOT}/STATUS.txt"
BATCH = int(os.environ.get("BATCH", "25")); LIMIT = int(os.environ.get("LIMIT", "100000"))
stop = False
def on_sig(*_):
    global stop; stop = True
signal.signal(signal.SIGTERM, on_sig); signal.signal(signal.SIGINT, on_sig)
def in_window():
    if os.environ.get("FORCE_WINDOW") == "1": return True  # jednorazowo, za zgoda wlasciciela
    n = datetime.now(ZoneInfo("Europe/Warsaw")); m = n.hour * 60 + n.minute
    return 6 * 60 + 55 <= m < 18 * 60 + 50
man = json.load(open(f"{ROOT}/manifest.json")); os.makedirs(OUT, exist_ok=True)
done_ids = lambda: {os.path.basename(f)[:-4] for f in glob.glob(f"{OUT}/*.jpg")}
def status(s):
    open(STATUS, "w").write(f"{len(done_ids())}/{len(man)} {s}\n")
base = {"settings_version": 2.73, "model_type": "flux2_klein_4b", "type": "Flux 2 Klein 4B", "image_mode": 1,
        "resolution": os.environ.get("RES", "768x768"), "num_inference_steps": 4, "guidance_scale": 1, "embedded_guidance_scale": 1,
        "batch_size": 1, "video_prompt_type": "", "remove_background_images_ref": 0}
made = 0
while not stop:
    if not in_window(): status("PAUZA guard godzinowy"); sys.exit(75)
    d = done_ids(); todo = [m for m in man if m["id"] not in d][:min(BATCH, LIMIT - made)]
    if not todo:
        open(f"{ROOT}/DONE", "w").write("ok\n"); status("DONE"); sys.exit(0)
    tmp = f"{ROOT}/tmp"; shutil.rmtree(tmp, ignore_errors=True); os.makedirs(tmp)
    tasks = [dict(base, prompt=m["prompt"], seed=m["seed"]) for m in todo]
    json.dump(tasks, open(f"{ROOT}/batch.json", "w"))
    subprocess.run(["nice", "-n", "10", "timeout", "1800", PY, "wgp.py", "--process", f"{ROOT}/batch.json", "--output-dir", tmp], cwd=W)
    bys = {m["seed"]: m["id"] for m in todo}; got = 0
    for f in glob.glob(f"{tmp}/*.jpg"):
        s = re.search(r"seed(\d+)", f)
        if s and int(s.group(1)) in bys:
            os.replace(f, f"{OUT}/{bys[int(s.group(1))]}.jpg"); got += 1
    made += len(todo); status(f"partia ok ({got}/{len(todo)})")
    if got == 0: status("BLAD partia pusta"); sys.exit(1)
    if made >= LIMIT: break
status("zatrzymany" if stop else "limit")
sys.exit(75 if stop else 0)
