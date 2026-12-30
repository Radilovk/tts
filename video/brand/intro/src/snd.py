# the ident's music: a small orchestra (FluidR3 soundfont) — D minor, the heroic step Bb–C–D, a hit in D major, the sign: A–F#–D
import struct,subprocess,numpy as np,wave
T=960 # ticks a second (tempo 60, 960 ppq)
ev=[]
def prog(c,p,vol=100,pan=64,rev=90): ev.extend([(0,0,bytes([0xC0|c,p])),(0,0,bytes([0xB0|c,7,vol])),(0,0,bytes([0xB0|c,10,pan])),(0,0,bytes([0xB0|c,91,rev])),(0,0,bytes([0xB0|c,11,127]))])
SH=2.2
def M(x): return float(np.interp(x,[0,.5,2.35,20],[0,1.25,4.55,22.2]))
def note(c,t,d,n,v):
    d=M(t+d)-M(t);t=M(t)
    ev.append((int(t*T),2,bytes([0x90|c,n,int(v)])));ev.append((int((t+d)*T),1,bytes([0x80|c,n,0])))
def swell(c,pts,step=.04):
    pts=[(M(a),x) for a,x in pts]
    for (a,x),(b,y) in zip(pts,pts[1:]):
        k=a
        while k<b: ev.append((int(k*T),1,bytes([0xB0|c,11,int(x+(y-x)*(k-a)/(b-a))])));k+=step
H=4.5
prog(0,48,112,52);prog(1,44,95,76);prog(2,52,88,64);prog(3,60,105,44);prog(4,47,120,64);prog(5,0,100,58);prog(6,46,96,78);prog(7,45,100,50);prog(8,43,115,70);prog(10,57,92,80);prog(11,9,70,84);prog(12,14,80,64);prog(13,42,105,60)
D2,A2,D3,F3,A3,D4,F4,A4,D5=38,45,50,53,57,62,65,69,74
# the camera leaves the film's picture: basses, then the strings open
for n in (26,38): note(8,.50,1.85,n,80)
for n in (D3,A3): note(0,.55,1.8,n,70)
for n in (D4,F4): note(0,.75,1.6,n,66)
swell(0,[(0,6),(.55,10),(1.2,66),(2.35,62),(3.4,85),(4.45,127),(4.5,127),(5.4,100),(6.9,62)]);swell(8,[(0,6),(.5,8),(1.4,80),(2.35,72),(4.45,127),(6.9,80)])
for n in (62,65): note(2,.9,1.45,n,62)
swell(2,[(0,30),(1.6,72),(2.35,64),(4.45,120),(5.5,96),(6.9,50)])
# every picture that comes into sight: a note of harp and piano, climbing
for t,n,v in [(.80,62,58),(1.0,65,60),(1.18,69,63),(1.46,72,66),(1.74,74,70),(2.02,77,74),(2.34,81,80)]:
    note(6,t,1.2,n,v);note(5,t,1.4,n,v-8)
# Bb – C : in, faster and faster
for t,d,ch,ba in [(2.35,1.12,(58,62,65,70),34),(3.47,1.0,(60,64,67,72),36)]:
    for n in ch: note(0,t,d,n,84);note(2,t,d,n,74)
    for n in (ba,ba+12): note(8,t,d,n,100)
    for n in ch[:3]: note(1,t,d,n+12,78)
    for n in (ch[0]-12,ch[2]-12): note(3,t,d,n,60 if t<3 else 92)
swell(1,[(0,10),(2.35,28),(3.4,70),(4.45,127),(4.6,60),(4.8,10)]);swell(3,[(0,40),(2.35,48),(3.45,80),(4.45,122),(4.5,127),(5.6,96),(6.9,40)])
# the pulse of the dive: plucked and bowed low strings, each step shorter
t=2.35;st=.30;k=0
pat=[0,7,12,7]
while t<H-.05:
    b=34 if t<3.47 else 36;n=b+12+pat[k%4];v=58+60*((t-2.35)/2.15)
    note(7,t,.12,n+12,v);note(13,t,st*.8,n,v*.9);t+=st;st=max(.085,st*.90);k+=1
t=3.3
while t<H-.03: note(4,t,.08,38 if t<4 else 45,30+90*((t-3.3)/1.2)**1.4);t+=.062
# the hit
for n in (38,45,50,54,57,62): note(0,H,2.2,n,118)
for n in (26,38): note(8,H,2.2,n,124)
for n in (50,57,62,66): note(3,H,1.9,n,120)
for n in (62,66,69,74): note(2,H,2.3,n,104)
for n in (62,69): note(10,H,.9,n,100)
note(4,H,1.5,38,127);note(4,H+.002,1.5,26,120)
note(9,H,2.4,49,118);note(9,H,2.4,57,96);note(9,H,1.,36,127);note(9,H-1.0,1.,55,40)
swell(10,[(4.5,120),(5.4,40),(5.5,0)])
# the sign of the channel, on the name
for tt,n in [(4.98,81),(5.30,78),(5.66,74)]:
    note(5,tt,1.5,n,104);note(6,tt,1.4,n,92);note(11,tt,1.4,n,84);note(5,tt,1.5,n-12,78)
note(12,5.66,1.4,62,70)
def var(x):
    o=[x&127];x>>=7
    while x: o.append(128|x&127);x>>=7
    return bytes(o[::-1])
ev.sort(key=lambda e:(e[0],e[1]));b=b'\0\xff\x51\x03'+(1000000).to_bytes(3,'big');p=0
for a,_,m in ev: b+=var(a-p)+m;p=a
b+=var(T)+b'\xff\x2f\0'
open('m.mid','wb').write(b'MThd'+struct.pack('>IHHH',6,0,1,T)+b'MTrk'+struct.pack('>I',len(b))+b)
subprocess.run(['fluidsynth','-ni','-q','-g','0.55','-r','48000','-o','synth.reverb.room-size=0.85','-o','synth.reverb.level=0.55','-o','synth.reverb.width=60','-o','synth.reverb.damp=0.25','-F','m.wav','/usr/share/sounds/sf2/FluidR3_GM.sf2','m.mid'],check=True)
w=wave.open('m.wav');m=np.frombuffer(w.readframes(w.getnframes()),'<i2').reshape(-1,2).astype(float)/32768;print('music peak',np.abs(m).max(),len(m)/48000)
R=48000;n=int(9.2*R);m=np.vstack([m,np.zeros((n,2))])[:n];t=np.interp(np.arange(n)/R,[0,1.25,4.55,22.2],[0,.5,2.35,20]);rg=np.random.default_rng(3)
import sys
if len(sys.argv)>1:
    w=wave.open(sys.argv[1]);m=np.frombuffer(w.readframes(n),'<i2').reshape(-1,2).astype(float)/32768;m=np.vstack([m,np.zeros((n,2))])[:n]
    m*=np.clip((t-.35)/.8,0,1)[:,None]
def filt(x,lo,hi,tilt=0):
    X=np.fft.rfft(x);f=np.fft.rfftfreq(len(x),1/R);X*=1/(1+(f/hi)**4)*(1-1/(1+(f/lo)**4)) if lo else 1/(1+(f/hi)**4);return np.fft.irfft(X,len(x))
def band(pts): # noise whose brightness follows the picture: a few bands, each with its own loudness
    o=np.zeros((n,2))
    for (lo,hi),env in pts:
        for c in (0,1): o[:,c]+=filt(rg.standard_normal(n),lo,hi)*env
    return o
def e(a,b,p=1): return np.clip((t-a)/(b-a),0,1)**p
fall=lambda a,d:np.where(t<a,1,np.exp(-(t-a)/d))
bump=lambda a,c,z:np.sin(np.pi*np.clip(np.where(t<c,(t-a)/(c-a)*.5,.5+(t-c)/(z-c)*.5),0,1))**2
# the film's picture pulled away: a soft deep breath out, then air; the dive: wind that rises; the way into the story
fx=band([((60,400),.09*bump(.3,.95,2.0)),((400,1800),.050*bump(.35,1.0,2.0)),((90,500),.16*e(2.5,4.5,2.2)*fall(4.5,.08)),((500,2500),.075*e(2.8,4.5,2.6)*fall(4.5,.08)),((2500,9000),.045*e(3.2,4.5,3)*fall(4.5,.08)),((150,900),.10*bump(6.42,6.86,7.0)),((900,5000),.035*bump(6.5,6.88,7.0))])
boom=np.where(t>=H,np.sin(2*np.pi*np.cumsum(36+62*np.exp(-np.clip(t-H,0,9)/.07))/R)*np.exp(-np.clip(t-H,0,9)/.75),0)*.42
deep=np.sin(2*np.pi*np.cumsum(58-22*e(0,.8))/R)*bump(.4,.75,1.8)*.06
mm=m/np.abs(m).max()*.80*(10**(np.interp(t,[0,2.3,4.45,4.5],[9,8,1,0] if len(sys.argv)<2 else [4,3,0,0])/20))[:,None]
end=np.clip((7.0-t)/.45,0,1)**.7
o=(mm+(boom+deep)[:,None])*end[:,None]+fx
# (a hall over it all)
q=np.random.default_rng(5);k=int(2.2*R);N=1<<20
for c in (0,1):
    ir=filt(q.standard_normal(k),180,6500)*np.exp(-np.arange(k)/R/.55);ir/=np.sqrt((ir**2).sum());o[:,c]+=.16*np.fft.irfft(np.fft.rfft(o[:,c],N)*np.fft.rfft(ir,N),N)[:n]
o*=np.clip(t/.03,0,1)[:,None]*np.clip((7-t)/.03,0,1)[:,None];o=np.tanh(o*1.1);o*=.84/np.abs(o).max()
w=wave.open((sys.argv[2] if len(sys.argv)>2 else 'ident.wav'),'wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(R);w.writeframes((o*32767).astype('<i2').tobytes());w.close()
r=20*np.log10(np.sqrt((o[:len(o)//(R//4)*(R//4)].reshape(-1,R//4,2)**2).mean((1,2)))+1e-9);print(np.round(r,1))
