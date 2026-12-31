# Render frames.json (tampak samping) jadi preview.png.  Pakai: python3 render.py
import json, math
from PIL import Image, ImageDraw
D=json.load(open('frames.json')); F=D['frames']; b=D['bench']; C,W,H,S=6,230,230,2
rows=math.ceil(len(F)/C); im=Image.new('RGB',(C*W*S,rows*H*S),(245,245,245)); d=ImageDraw.Draw(im)
for n,fr in enumerate(F):
    ox,oy,cz=(n%C)*W,(n//C+1)*H-14,fr['cz']
    P=lambda z,y: ((ox+W/2+(z-cz)*1.1)*S,(oy-y*1.15)*S)
    d.rectangle([(ox*S,(oy-H+16)*S),((ox+W)*S-2,(oy+12)*S)],outline=(215,215,215))
    if b and fr['t']>=2.4:
        d.rectangle([P(b['z0'],b['top']),P(b['z1'],b['top']-6)],fill=(150,100,60))
        for z in (b['z0']+3,b['z1']-7): d.rectangle([P(z,b['top']-6),P(z+4,0)],fill=(150,100,60))
    out=[]
    for t in fr['tris']:
        a,q,e=t; u=[q[i]-a[i] for i in range(3)]; v=[e[i]-a[i] for i in range(3)]
        nr=(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]); l=math.sqrt(sum(c*c for c in nr)) or 1
        sh=int(min(60+150*abs(nr[0]-0.3*nr[1])/l,230))
        out.append((-sum(p[0] for p in t),[P(p[2],p[1]) for p in t],sh))
    for _,poly,sh in sorted(out,key=lambda o:o[0]): d.polygon(poly,fill=(sh,sh,min(sh+20,255)))
    d.line([(ox*S,oy*S),((ox+W)*S,oy*S)],fill=(200,80,80),width=2)
    d.text(((ox+6)*S,(oy-H+20)*S),f"{fr['t']:.1f} dtk",fill=(60,60,60))
im.resize((C*W,rows*H),Image.LANCZOS).save('preview.png')
