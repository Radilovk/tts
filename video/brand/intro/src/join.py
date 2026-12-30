# joins the ident to a film: needs full.wav (the film's own sound), voice.wav (the bare voice) and ident.wav; the numbers are the detox film's:
# 20.62–21.05 s its last word, 524 the frame where the word ends, 23.48 s where the story begins
import wave,numpy as np
def r(f):
    w=wave.open(f);c=w.getnchannels();x=np.frombuffer(w.readframes(w.getnframes()),'<i2').reshape(-1,c).astype(float)/32768;return x if c==2 else np.repeat(x,2,1),w.getframerate()
R=48000;a,_=r('full.wav');T=524/25;D=9.2;B=23.48;v,vr=r('voice.wav')
i=r('ident.wav')[0]*10**(-5/20);L=round(T*R);LD=round(D*R);o=np.zeros((L+LD+20*R,2))
h=a[:round(21.36*R)].copy();t=np.arange(len(h))/R;h*=np.cos(np.pi/2*np.clip((t-20.98)/.36,0,1))[:,None];o[:len(h)]+=h
# the last word and its blow ring out in a hall, and the picture stands still in that ringing
q=np.random.default_rng(2);k=int(3.2*R);N=1<<19;s=round(20.62*R)
def ir(lo,hi,rt):
    x=q.standard_normal(k);X=np.fft.rfft(x);f=np.fft.rfftfreq(k,1/R);x=np.fft.irfft(X/(1+(f/hi)**4)*(1-1/(1+(f/lo)**4)),k)*np.exp(-np.arange(k)/R*6.9/rt)*np.clip(np.arange(k)/R/.05,0,1);return x/np.sqrt((x**2).sum())
vs=v[round(20.62*vr):round(21.05*vr),0];vs=np.interp(np.arange(0,.43,1/R),np.arange(len(vs))/vr,vs)
bl=h[s:].mean(1)
for c in (0,1):
    for x,g,p in((vs,.55,(220,3200,2.6)),(bl,.22,(45,900,2.4))):
        y=np.fft.irfft(np.fft.rfft(x,N)*np.fft.rfft(ir(*p),N),N)[:round(3.6*R)]*g;o[s:s+len(y),c]+=y
o[L:L+len(i)]+=i
z=a[round(B*R):round((B+20)*R)].copy();n=int(.05*R);z[:n]*=np.linspace(0,1,n)[:,None];o[L+LD:L+LD+len(z)]+=z
print('peak',np.abs(o).max());o=np.clip(o,-.99,.99)
w=wave.open('joined.wav','wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(R);w.writeframes((o*32767).astype('<i2').tobytes());w.close()
x=o[round(20.5*R):round(31*R)];h=R//5;x=x[:len(x)//h*h].reshape(-1,h,2);print(*[f'{20.5+j*.2:.1f}:{d:.0f}' for j,d in enumerate(20*np.log10(np.sqrt((x**2).mean((1,2)))+1e-6))])
