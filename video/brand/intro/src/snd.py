# the ident's sound, all synthesised: a dive that quickens, the chambers ticking past, a hit, three notes going down
import numpy as np,wave
R=48000;D=5.0;H=2.5;n=int(R*D);t=np.arange(n)/R;rg=np.random.default_rng(7);L=np.zeros(n);Q=np.zeros(n)
def lp(x,fc):  # one-pole, fc may move
    k=1-np.exp(-2*np.pi*np.broadcast_to(fc,x.shape)/R);y=np.empty_like(x);s=0.
    for i in range(len(x)): s+=k[i]*(x[i]-s);y[i]=s
    return y
e=np.clip(t/H,0,1)
nl,nr=rg.standard_normal(n),rg.standard_normal(n);fc=150+5200*e**3.2
bodyL=lp(lp(nl,fc),fc)-lp(nl,fc*.18);bodyR=lp(lp(nr,fc),fc)-lp(nr,fc*.18)
gate=np.where(t<H,1,np.exp(-(t-H)/.10));env=(.05+.95*e**2.3)*gate*np.clip(t/.25,0,1)
L+=bodyL*env*.9;Q+=bodyR*env*.9
f=42+70*e**2.4;ph=2*np.pi*np.cumsum(f)/R;dr=(np.sin(ph)+.45*np.sin(2*ph+.3)+.25*np.sin(3.01*ph))*(.10+.32*e**1.6)*gate*np.clip(t/.3,0,1);L+=dr;Q+=dr
# a chamber passes: a soft glassy tick, 11 a turn of the camera's own path, from side to side, rising
a=np.minimum(t,H-.35);V=.35*a+.40*a**2.6;c=V*5.5;idx=np.where(np.diff(np.floor(c))>0)[0]
sc=[0,3,5,7,10,12,15,17,19,22,24]
for j,i in enumerate(idx):
    m=int(.16*R);m=min(m,n-i);tt=np.arange(m)/R;fq=440*2**(sc[min(j,len(sc)-1)%11]/12+ (j//11));fq=min(fq,3200)
    s=(np.sin(2*np.pi*fq*tt)+.4*np.sin(2*np.pi*fq*2.76*tt))*np.exp(-tt/.035)*.10*(.5+.5*e[i]);p=.5+.42*np.sin(j*1.9);L[i:i+m]+=s*(1-p);Q[i:i+m]+=s*p
def at(t0,s,g=1,p=.5):
    i=int(t0*R);m=min(len(s),n-i);L[i:i+m]+=s[:m]*g*np.sqrt(2)*np.cos(p*np.pi/2);Q[i:i+m]+=s[:m]*g*np.sqrt(2)*np.sin(p*np.pi/2)
tt=np.arange(int(2.4*R))/R
boom=np.sin(2*np.pi*np.cumsum(38+75*np.exp(-tt/.055))/R)*np.exp(-tt/.62);at(H,boom,1.05)
at(H,lp(rg.standard_normal(len(tt)),900)*np.exp(-tt/.09),1.1)
air=rg.standard_normal(len(tt));air-=lp(air,3500);at(H,air*np.exp(-tt/.33)*.10,1,.3);at(H+.013,air[::-1]*np.exp(-tt/.33)*.10,1,.7)
# the sign of the channel: A – E – A, a step down each time, on the letters
for k,(fq,dt,g,p) in enumerate([(880,.16,.20,.36),(659.26,.42,.22,.62),(440,.68,.30,.5)]):
    s=sum(w*np.sin(2*np.pi*fq*h*tt+q)*np.exp(-tt/d) for h,w,d,q in [(1,1,1.0,0),(2.0,.35,.55,.4),(3.01,.16,.30,1),(5.4,.07,.10,2)])*np.clip(tt/.004,0,1);at(H+dt,s,g,p)
    if k==2: at(H+dt,(np.sin(2*np.pi*110*tt)+.6*np.sin(2*np.pi*55*tt))*np.exp(-tt/1.0)*np.clip(tt/.02,0,1),.30)
# the room, and the last breath in as the camera dives again
def rev(x,seed):
    q=np.random.default_rng(seed);m=int(1.7*R);ir=lp(q.standard_normal(m),4200)*np.exp(-np.arange(m)/R/.42);ir/=np.sqrt((ir**2).sum());N=1<<int(np.ceil(np.log2(n+m)));return np.fft.irfft(np.fft.rfft(x,N)*np.fft.rfft(ir,N))[:n]
wet=np.where(t<H,.10,.26);L,Q=L+wet*rev(L,1),Q+wet*rev(Q,2)
b=np.clip((t-(D-.55))/.40,0,1)**2*np.clip((D-.05-t)/.10,0,1);w=lp(rg.standard_normal(n),400+3500*np.clip((t-(D-.55))/.5,0,1));L+=w*b*.45;Q+=w*b*.45
print('start',np.abs(L[:200]).max(),idx[:3]);o=np.stack([L,Q],1)*np.clip(t/.12,0,1)[:,None]*np.clip((D-t)/.12,0,1)[:,None];o=np.tanh(o*1.15);o*=.89/np.abs(o).max()
w=wave.open('ident.wav','wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(R);w.writeframes((o*32767).astype('<i2').tobytes());w.close()
