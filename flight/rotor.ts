// The rotor sound: a voice for each of the four motors.
/* The flight model has one combined thrust, not four motors. The sound infers them: the change in body rates from frame to frame is the
   angular acceleration, which is what a flight controller asks of differential thrust, and yaw also holds a steady diagonal split. A
   quad-X mixer with air mode keeps every motor at idle or above and gives up throttle before it gives up control.

   Each motor is one oscillator at its shaft rate with a custom wave (the blade-pass harmonic carries the tone; weak imbalance and sideband
   harmonics; an electrical boost at twice the blade-pass rate), a tracking lowpass, an idle whine at the cogging order, and per-motor
   detune, slow drift and fast jitter fed into the oscillator's detune at audio rate. Broadband noise is pulsed at the mean blade-pass
   rate. Prop wash adds warble, motors fighting each other and a louder hiss.

   The 26 internal values were tuned by ear (BASELINE). Pilots see four settings (SETTINGS); paramsFor turns them into the 26, and the
   defaults give BASELINE exactly. With 26 values of one's own (Base), the settings move from those. Nothing here reads or changes the flight: the page hands in rates, thrust and prop wash each frame. */

export type Params = {
  fsMax:number, blades:number, lag:number, decay:number, imb:number, side:number, elec:number, bright:number, whine:number, cog:number,
  bb:number, bbCenter:number, am:number, loud:number, motorVol:number, jitter:number, drift:number, detune:number, alphaFull:number,
  yawFull:number, yawHold:number, idle:number, width:number, washDepth:number, washDiff:number, vol:number,
};
/* The four pilot settings. volume: the trainer's rotorVol, 0 (off) to 3, BASELINE at 0.5. size: 0 whoop, 0.5 five-inch, 1 deeper still. character:
   0 smooth to 1 raw. split: 0 subtle to 1 strong. Character and split are BASELINE in the middle. */
export type Settings = {volume:number, size:number, character:number, split:number};
/* One frame of flight as the sound needs it. Rates and accelerations are body axes in the pilot's sense: roll right, pitch nose down,
   yaw right, rad/s and rad/s². thrust is the combined motor command 0..1; wash is prop wash 0..1. */
export type FlightSound = {on:boolean, thrust:number, alpha:readonly number[], yawRate:number, wash:number};
export type Motor = {name:string, x:number, y:number, d:number, cmd:number, rpm:number};
export type RotorVoice = {
  motors:readonly Motor[],
  params():Params,
  setParams(p:Params):void,
  setVolume(v:number):void,
  update(f:FlightSound, dt:number):void,
  stop():void,
};

export const BASELINE:Readonly<Params> = Object.freeze({fsMax:720,blades:3,lag:0.012,decay:3.5,imb:-36,side:-35,elec:4.5,bright:1,
  whine:-46,cog:62,bb:-14,bbCenter:4,am:0.5,loud:2.2,motorVol:-9,jitter:6,drift:12,detune:1,alphaFull:530,yawFull:250,yawHold:0.025,
  idle:0.05,width:0.3,washDepth:55,washDiff:0.18,vol:-6});
export const SETTINGS:Readonly<Settings> = Object.freeze({volume:0.5,size:0,character:0.5,split:0.5});
/* The range of each value: the rotor lab's Advanced sliders, and the bounds a saved sound and the settings moving it are held to. Every
   value the four settings give from BASELINE is inside them. */
export const RANGES:Readonly<Record<keyof Params,readonly [number,number]>> = Object.freeze({fsMax:[150,1500],blades:[2,5],
  lag:[0.005,0.06],decay:[1,12],imb:[-50,-6],side:[-50,-10],elec:[0,9],bright:[0.3,2],whine:[-70,-10],cog:[12,96],bb:[-50,0],
  bbCenter:[1,10],am:[0,1],loud:[1,4],motorVol:[-30,6],jitter:[0,60],drift:[0,60],detune:[0,3],alphaFull:[100,2000],yawFull:[50,1000],
  yawHold:[0,0.08],idle:[0,0.2],width:[0,1],washDepth:[0,200],washDiff:[0,0.5],vol:[-40,6]});
/* A pilot's own sound: 26 values, the Size they were made at, and when (ms since 1970, 0 unknown).
   With one, the settings move from it instead of from BASELINE (paramsFor). */
export type Base = {size:number, params:Params, at:number};

/* What each setting moves. Size runs whoop, five-inch, deeper still; character and split run [low end, BASELINE, high end]. Fixed for everyone:
   blades, loud, am, idle, yawHold, bright and the output trim vol. */
const SIZE:Readonly<Record<string,readonly [number,number,number]>> = Object.freeze({fsMax:[720,420,240],lag:[0.012,0.03,0.03],
  decay:[3.5,6,8],cog:[62,84,84],bbCenter:[4,5,5],elec:[4.5,1.5,0]});
const CHARACTER:Readonly<Record<string,readonly [number,number,number]>> = Object.freeze({imb:[-48,-36,-24],side:[-46,-35,-24],
  detune:[0.3,1,2.2],drift:[4,12,28],jitter:[2,6,18],whine:[-60,-46,-34],bb:[-20,-14,-8]});
const SPLIT:Readonly<Record<string,readonly [number,number,number]>> = Object.freeze({alphaFull:[1060,530,265],yawFull:[500,250,125],
  washDepth:[25,55,110],washDiff:[0.08,0.18,0.34],width:[0.12,0.3,0.55]});
/* The values a setting moves by a ratio from a saved sound, as it moves them from BASELINE: frequencies, times and thresholds. The rest
   (levels in dB, cents, amounts) move by the same difference. */
const SCALED:ReadonlySet<string> = new Set(['fsMax','lag','cog','bbCenter','alphaFull','yawFull']);
/* The values that shape the motor wave: changing one rebuilds the four waves. */
const WAVE_KEYS:readonly (keyof Params)[] = ['blades','decay','imb','side','elec'];

const dB = (x:number) => Math.pow(10,x/20);
const unit = (v:unknown, fallback:number) => typeof v === 'number' && Number.isFinite(v) ? Math.max(0,Math.min(1,v)) : fallback;
const lerp = (a:number, b:number, t:number) => a+(b-a)*t;
const across = (r:readonly [number,number,number], t:number) => t < 0.5 ? lerp(r[0],r[1],t*2) : lerp(r[1],r[2],(t-0.5)*2);

/* The 26 internal values for the pilot settings. A missing or non-finite setting takes its default; out-of-range ones are clamped.
   With no base they come from BASELINE as tuned. With a base, Character and Motor split in the middle and Size at base.size
   give base.params exactly; moving a setting shifts each value it moves as it would from BASELINE between the same two positions (a
   ratio for SCALED values, a difference for the rest), held to RANGES. A missing Size is the base's. */
export function paramsFor(s:Partial<Settings>, base:Base|null = null):Params {
  const size = unit(s.size,base ? base.size : SETTINGS.size), character = unit(s.character,SETTINGS.character);
  const split = unit(s.split,SETTINGS.split);
  if (!base) {
    const p:Params = {...BASELINE};
    for (const [k,r] of Object.entries(SIZE)) p[k as keyof Params] = across(r,size);
    for (const [k,r] of Object.entries(CHARACTER)) p[k as keyof Params] = across(r,character);
    for (const [k,r] of Object.entries(SPLIT)) p[k as keyof Params] = across(r,split);
    return p;
  }
  const p:Params = {...base.params};
  const move = (key:string, from:number, to:number) => {
    const k = key as keyof Params, [lo,hi] = RANGES[k];
    p[k] = Math.max(lo,Math.min(hi,SCALED.has(k) ? p[k]*(to/from) : p[k]+(to-from)));
  };
  for (const [k,r] of Object.entries(SIZE)) move(k,across(r,base.size),across(r,size));
  for (const [k,r] of Object.entries(CHARACTER)) move(k,r[1],across(r,character));
  for (const [k,r] of Object.entries(SPLIT)) move(k,r[1],across(r,split));
  return p;
}
/* A saved sound as read back from storage or pasted settings, or null when it is not one: every one of the 26 values must be a finite
   number. Values are held to RANGES (blades to a whole number), size to 0..1, and a missing or bad time is 0. */
export function baseFrom(v:unknown):Base|null {
  if (!v || typeof v !== 'object') return null;
  const o = v as {size?:unknown, params?:unknown, at?:unknown};
  if (!o.params || typeof o.params !== 'object') return null;
  const src = o.params as Record<string,unknown>, params = {...BASELINE};
  for (const k of Object.keys(BASELINE) as (keyof Params)[]) {
    const x = src[k];
    if (typeof x !== 'number' || !Number.isFinite(x)) return null;
    const [lo,hi] = RANGES[k];
    params[k] = Math.max(lo,Math.min(hi,k === 'blades' ? Math.round(x) : x));
  }
  return {size:unit(o.size,SETTINGS.size), params, at:typeof o.at === 'number' && Number.isFinite(o.at) && o.at > 0 ? o.at : 0};
}
/* The output gain for a volume setting: 1 at the default 0.5, linear, 0 for 0 or anything that is not a positive number. */
export function volumeGain(v:unknown):number { return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v/SETTINGS.volume : 0; }

/* A Betaflight quad-X from above. x: +1 right; y: +1 front; d: +1 for the diagonal whose speed-up yaws right. */
const LAYOUT:readonly {name:string,x:number,y:number,d:number}[] = Object.freeze([
  {name:'RR',x:1,y:-1,d:1},{name:'FR',x:1,y:1,d:-1},{name:'RL',x:-1,y:-1,d:-1},{name:'FL',x:-1,y:1,d:1}]);

/* The audio-side mixer: four motor commands 0..1 from collective thrust, angular acceleration (the differential thrust), a steady yaw
   split and prop-wash turbulence (washN, three values -1..1). Air mode keeps the split and gives up throttle; no motor drops below idle. */
export function mixMotors(p:Params, thrust:number, alpha:readonly number[], yawRate:number, wash:number, washN:readonly number[]):number[] {
  const cl = (x:number) => Math.max(-0.5,Math.min(0.5,x));
  const wd = p.washDiff*wash*3;
  const dR = cl(0.5*alpha[0]/p.alphaFull+wd*washN[0]), dP = cl(0.5*alpha[1]/p.alphaFull+wd*washN[1]);
  const dY = cl(0.5*alpha[2]/p.yawFull+p.yawHold*yawRate+wd*0.5*washN[2]);
  const m = LAYOUT.map(M => thrust+dR*(-M.x)+dP*(-M.y)+dY*M.d);
  const hi = Math.max(...m); if (hi > 1) for (let i = 0; i < 4; i++) m[i] -= hi-1;
  const lo = Math.min(...m); if (lo < p.idle) for (let i = 0; i < 4; i++) m[i] += p.idle-lo;
  return m.map(v => Math.max(0,Math.min(1,v)));
}

/* Prop wash from flight: falling into the quad's own wake (velocity along its up axis at about -1 m/s or lower, full by -3 m/s) while
   the motors push (thrust from 0.08, full by 0.2, hover at the default thrust to weight). 0..1. */
export function washFrom(upSpeed:number, thrust:number):number {
  const fall = unit((-upSpeed-1)/2,0), push = unit((thrust-0.08)/0.12,0);
  return fall*push;
}

/* Angular acceleration from body rates sampled once a frame, smoothed with a 10 ms time constant. A frame of more than 0.1 s, or the
   first frame after reset, gives zeros: a pause or a teleport is not a manoeuvre. */
export const ACCEL_SMOOTH = 0.01;
export function createAccelEstimator() {
  const prev = [0,0,0], a = [0,0,0];
  let primed = false;
  return {
    update(rates:readonly number[], dt:number):readonly number[] {
      if (!(dt > 0 && dt <= 0.1) || !primed) {
        for (let i = 0; i < 3; i++) { prev[i] = rates[i]; a[i] = 0; }
        primed = true;
        return a;
      }
      const k = 1-Math.exp(-dt/ACCEL_SMOOTH);
      for (let i = 0; i < 3; i++) { a[i] += ((rates[i]-prev[i])/dt-a[i])*k; prev[i] = rates[i]; }
      return a;
    },
    reset() { primed = false; a.fill(0); },
  };
}

type MotorNodes = {osc:OscillatorNode, lp:BiquadFilterNode, g:GainNode, pan:StereoPannerNode, wh:OscillatorNode, whg:GainNode,
  fg:GainNode, sg:GainNode, ag:GainNode};
type MotorState = Motor & {imbOff:number, det:number, phases:number[]};

/* The voice: builds its nodes on ac and plays into out. rand is the randomness for each motor's character and the noise. */
export function createRotorVoice(ac:BaseAudioContext, out:AudioNode, initial:Params, rand:()=>number = Math.random):RotorVoice {
  let p:Params = {...initial}, gain = 1, live = false;
  const washN = [0,0,0];
  const motors:MotorState[] = LAYOUT.map(M => ({...M, cmd:0, rpm:0, imbOff:(rand()*2-1)*4, det:rand()*2-1,
    phases:Array.from({length:49},() => rand()*Math.PI*2)}));
  function smoothNoise(sec:number, pts:number) {
    const sr = ac.sampleRate, n = Math.floor(sr*sec), b = ac.createBuffer(1,n,sr), d = b.getChannelData(0);
    const k = Math.max(2,Math.round(sec*pts)), v:number[] = [];
    for (let i = 0; i < k; i++) v.push(rand()*2-1);
    v.push(v[0]);
    let ss = 0;
    for (let i = 0; i < n; i++) {
      const q = i/n*k, j = Math.floor(q), u = (1-Math.cos((q-j)*Math.PI))/2, y = v[j]*(1-u)+v[j+1]*u;
      d[i] = y; ss += y*y;
    }
    const r = Math.sqrt(ss/n) || 1;
    for (let i = 0; i < n; i++) d[i] /= r;
    return b;
  }
  function whiteNoise(sec:number) {
    const sr = ac.sampleRate, b = ac.createBuffer(1,Math.floor(sr*sec),sr), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = rand()*2-1;
    return b;
  }
  const sources:AudioScheduledSourceNode[] = [];
  function loop(buf:AudioBuffer, rate:number) {
    const s = ac.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    s.start(0,rand()*buf.duration); sources.push(s); return s;
  }
  /* One wave per motor: the fundamental is the shaft rate, so harmonic h is h times it; every blades-th harmonic is a blade-pass one. */
  function motorWave(m:MotorState) {
    const N = 48, B = p.blades, re = new Float32Array(N+1), im = new Float32Array(N+1);
    for (let h = 1; h <= N; h++) {
      let L:number;
      if (h%B === 0) { const k = h/B; L = -p.decay*(k-1); if (k === 2) L += p.elec; }
      else if (h < B) L = p.imb+m.imbOff-(h-1)*6;
      else L = p.side+m.imbOff*0.5-p.decay*Math.floor(h/B)*0.7;
      const a = dB(L); re[h] = a*Math.cos(m.phases[h]); im[h] = a*Math.sin(m.phases[h]);
    }
    return ac.createPeriodicWave(re,im,{disableNormalization:true});
  }

  const master = ac.createGain(); master.gain.value = 0;
  const comp = ac.createDynamicsCompressor(); comp.threshold.value = -10; comp.ratio.value = 4;
  master.connect(comp); comp.connect(out);
  const fastB = smoothNoise(8,40), slowB = smoothNoise(16,2), white = whiteNoise(2);
  const nodes:MotorNodes[] = motors.map(m => {
    const osc = ac.createOscillator(); osc.setPeriodicWave(motorWave(m)); osc.frequency.value = 300;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = 4000;
    const g = ac.createGain(); g.gain.value = 0;
    const pan = ac.createStereoPanner(); pan.pan.value = m.x*p.width;
    const wh = ac.createOscillator(); wh.type = 'triangle'; wh.frequency.value = 6000;
    const whg = ac.createGain(); whg.gain.value = 0;
    osc.connect(lp); lp.connect(g); g.connect(pan); pan.connect(master); wh.connect(whg); whg.connect(pan);
    // per-motor variation at audio rate, into the oscillators' detune (cents); the fast part also wobbles the level under prop wash
    const fast = loop(fastB,0.9+0.2*rand()), slow = loop(slowB,0.8+0.4*rand());
    const fg = ac.createGain(), sg = ac.createGain(), ag = ac.createGain(); ag.gain.value = 0;
    fast.connect(fg); slow.connect(sg); fg.connect(osc.detune); sg.connect(osc.detune); fg.connect(wh.detune); sg.connect(wh.detune);
    fast.connect(ag); ag.connect(g.gain);
    osc.start(); wh.start(); sources.push(osc,wh);
    return {osc,lp,g,pan,wh,whg,fg,sg,ag};
  });
  // broadband: band-passed noise, pulsed at the mean blade-pass rate
  const nz = loop(white,1), bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
  const amG = ac.createGain(), amOsc = ac.createOscillator(), amD = ac.createGain(), bbG = ac.createGain(); bbG.gain.value = 0;
  amOsc.frequency.value = 900; amOsc.connect(amD); amD.connect(amG.gain); amOsc.start(); sources.push(amOsc);
  nz.connect(bp); bp.connect(amG); amG.connect(bbG); bbG.connect(master);

  function setParams(next:Params) {
    const rebuild = WAVE_KEYS.some(k => next[k] !== p[k]);
    p = {...next};
    if (rebuild) motors.forEach((m,i) => nodes[i].osc.setPeriodicWave(motorWave(m)));
  }
  function setVolume(v:number) { gain = volumeGain(v); }
  function update(f:FlightSound, dt:number) {
    const t = ac.currentTime, on = f.on && gain > 0;
    if (!on) {
      if (live) { master.gain.setTargetAtTime(0,t,0.05); live = false; }
      return;
    }
    live = true;
    const step = dt > 0 ? Math.min(dt,0.1) : 0;
    // prop-wash turbulence: a random torque demand on each axis, the flight controller fighting the wake (2 ms steps, as tuned)
    for (let n = Math.ceil(step/0.002), s = 0; s < n; s++) {
      const k = Math.min(1,step/n*25);
      for (let i = 0; i < 3; i++) washN[i] += ((rand()*2-1)-washN[i])*k;
    }
    const cmd = mixMotors(p,f.thrust,f.alpha,f.yawRate,f.wash,washN);
    let sum = 0;
    motors.forEach((M,i) => {
      const v = nodes[i], rpmT = Math.sqrt(cmd[i]), fs = p.fsMax*rpmT*(1+M.det*p.detune/100), bpf = p.blades*fs;
      M.cmd = cmd[i]; M.rpm += (rpmT-M.rpm)*(1-Math.exp(-step/p.lag)); sum += rpmT;
      v.osc.frequency.setTargetAtTime(fs,t,p.lag);
      v.lp.frequency.setTargetAtTime(Math.min(18000,bpf*(2+6*rpmT)*p.bright),t,p.lag);
      const amp = dB(p.motorVol)*0.25*Math.pow(rpmT,p.loud); v.g.gain.setTargetAtTime(amp,t,p.lag);
      v.ag.gain.setTargetAtTime(amp*0.35*f.wash,t,0.03);
      const wf = p.cog*fs; v.wh.frequency.setTargetAtTime(Math.min(wf,20000),t,p.lag);
      v.whg.gain.setTargetAtTime(wf > 17000 ? 0 : dB(p.whine)*Math.pow(1-rpmT,2),t,p.lag);
      v.fg.gain.setTargetAtTime(p.jitter+f.wash*p.washDepth,t,0.03); v.sg.gain.setTargetAtTime(p.drift,t,0.1);
      v.pan.pan.setTargetAtTime(M.x*p.width,t,0.05);
    });
    const mr = sum/4, mbpf = p.blades*p.fsMax*mr;
    bp.frequency.setTargetAtTime(Math.min(16000,mbpf*p.bbCenter),t,0.03);
    amOsc.frequency.setTargetAtTime(mbpf,t,0.03); amG.gain.setTargetAtTime(1-p.am,t,0.05); amD.gain.setTargetAtTime(p.am,t,0.05);
    bbG.gain.setTargetAtTime(dB(p.bb)*Math.pow(mr,2.5)*(1+1.5*f.wash),t,0.03);
    master.gain.setTargetAtTime(dB(p.vol)*gain,t,0.05);
  }
  function stop() {
    for (const s of sources) s.stop();
    comp.disconnect();
  }
  return {motors, params:() => ({...p}), setParams, setVolume, update, stop};
}
