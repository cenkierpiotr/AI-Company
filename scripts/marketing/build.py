# Montaz filmow marketingowych (fala 45): napisy dopasowane do faktycznych segmentow nagrania (raw/<id>.timing.json).
# Uzycie: MK_W=<docs/marketing> MK_OUT=<katalog> python3 build.py [id ...]
import json,subprocess,os,re,sys
HERE=os.path.dirname(os.path.abspath(__file__))
W=os.environ["MK_W"];OUT=os.environ["MK_OUT"];T=os.environ.get("MK_T","/tmp/mk2/work")
os.makedirs(T,exist_ok=True)
F="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
src=open(os.environ["MK_CAPS"]).read()
caps={};TT={}
for m in re.finditer(r"'(\d-[a-z-]+)': \{ title: '([^']*)', hook: '([^']*)', steps: \[(.*?)\] \}",src):
    caps[m[1]]=(m[3],re.findall(r"'([^']*)'",m[4]));TT[m[1]]=m[2]
cm=re.search(r"CTA = \{ title: '([^']*)', sub: '([^']*)' \}",src);CTA1,CTA2=cm[1],cm[2]
fix=lambda s:s.replace("ACOS","AI Company OS").replace("—","-")
def dur(p):return float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",p]))
def wrap(s,n):
    L=[];c=""
    for x in s.split():
        if len(c)+len(x)+1>n and c:L.append(c);c=x
        else:c=(c+" "+x).strip()
    L.append(c);return "\n".join(L)
def tf(name,txt):
    p=f"{T}/{name}.txt";open(p,"w").write(txt);return p
def dt(f,size,y,col="white",box=True,en=None):
    s=f"drawtext=fontfile={F}:textfile={f}:fontsize={size}:fontcolor={col}:x=(w-text_w)/2:y={y}:line_spacing=12"
    if box:s+=":box=1:boxcolor=0x0f172a@1:boxborderw=22"
    if en:s+=f":enable='{en}'"
    return s
def run(a):
    r=subprocess.run(["nice","-n","15","ffmpeg","-y","-loglevel","error","-threads","2"]+a);assert r.returncode==0
def segments(marks,d):
    # (indeks, od, do) w sekundach od poczatku przyciętego nagrania
    s0=max(0,marks.get("start",0)-0.3)
    d=min(d,max(marks.values())+14)
    idx=sorted((int(k[1:]),v) for k,v in marks.items() if k.startswith("c"))
    segs=[]
    for j,(i,t) in enumerate(idx):
        a=max(0,t-s0);b=(idx[j+1][1]-s0) if j+1<len(idx) else d-s0
        if f"x{i}" in marks:b=min(b,marks[f"x{i}"]-s0)  # napis znika przy zmianie ekranu
        segs.append((i,a,b))
    return s0,segs,d
def caption_filters(k,segs,size,y,wrapn,tag):
    fs=[]
    for i,a,b in segs:
        f=tf(f"{tag}{k}-c{i}",wrap(fix(caps[k][1][i]),wrapn))
        fs.append(dt(f,size,y,en=f"between(t,{a+0.15:.2f},{b-0.1:.2f})"))
    return ",".join(fs)
def card(k,kind):
    if kind=="intro":
        t=tf(k+"-t",wrap(fix(TT[k]),26));h=tf(k+"-h",wrap(fix(caps[k][0]),38));d=5
        vf=f"{dt(t,84,'(h-text_h)/2-130',box=False)},{dt(h,50,'(h)/2+110',col='0x7fd4ff',box=False)}"
    else:
        a=tf("cta1",wrap(CTA1,34));b=tf("cta2",wrap(CTA2,48));d=15
        vf=f"{dt(a,84,'(h-text_h)/2-70',box=False)},{dt(b,46,'(h)/2+60',col='0x7fd4ff',box=False)}"
    o=f"{T}/{k}-{kind}.mp4"
    run(["-f","lavfi","-i",f"color=c=0x0f172a:s=1920x1080:r=25:d={d}","-vf",vf+",format=yuv420p","-c:v","libx264","-preset","medium","-crf","20","-an",o]);return o
# Napisy glownego filmu: domyslnie wypalone w nagraniu (nakladka w stronie, zawsze zgodna z ekranem). MK_INPAGE=0 wraca do napisow z ffmpeg wg znacznikow czasu.
INPAGE=os.environ.get("MK_INPAGE","1")=="1"
def MAINVF(k,segs):
    if INPAGE:return ""
    return "drawbox=x=0:y=980:w=1920:h=100:color=0x0f172a:t=fill,"+caption_filters(k,segs,50,"1005",60,"m")+","
ONLY=sys.argv[1:];res=[]
for fn in sorted(os.listdir(W+"/raw")):
    if not fn.endswith(".webm") or fn.startswith("portrait-"):continue
    k=fn[:-5]
    if ONLY and k not in ONLY:continue
    raw=f"{W}/raw/{fn}";d=dur(raw);marks=json.load(open(f"{W}/raw/{k}.timing.json"))
    s0,segs,d=segments(marks,d)
    i=card(k,"intro");o=card(k,"outro");m=f"{T}/{k}-main.mp4"
    run(["-ss",f"{s0:.2f}","-t",f"{d-s0:.2f}","-i",raw,"-vf","scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0f172a,fps=25,"+(MAINVF(k,segs))+"format=yuv420p","-c:v","libx264","-preset","medium","-crf","20","-an",m])
    out=f"{OUT}/{k}.mp4";lst=f"{T}/{k}.lst";open(lst,"w").write("".join(f"file '{x}'\n" for x in (i,m,o)))
    run(["-f","concat","-safe","0","-i",lst,"-c","copy","-movflags","+faststart",out]);res.append(out)
    pr=f"{W}/raw/portrait-{k}.webm"
    if os.path.exists(pr):
        pd=dur(pr);pm=json.load(open(f"{W}/raw/portrait-{k}.timing.json"));ps0,psegs,pd=segments(pm,pd)
        rd=min(pd-ps0,40);pad=max(0,21-rd)
        psegs=[(i2,a,min(b,rd)) for i2,a,b in psegs if a<rd]
        hk=tf(k+"-rh",wrap(fix(caps[k][0]),24))
        fc=(f"[0:v]crop=720:1032:0:0,scale=1080:1548,fps=25,pad=1080:1920:0:220:color=0x0f172a,"
            f"{dt(hk,56,'(220-text_h)/2',box=False)},{caption_filters(k,psegs,44,'1775',32,'p')},tpad=stop_mode=clone:stop_duration={pad},format=yuv420p[v]")
        r=f"{OUT}/rolka-{k}.mp4"
        run(["-ss",f"{ps0:.2f}","-t",f"{rd:.2f}","-i",pr,"-filter_complex",fc,"-map","[v]","-c:v","libx264","-preset","medium","-crf","21","-an","-movflags","+faststart",r]);res.append(r)
print(json.dumps(res))
