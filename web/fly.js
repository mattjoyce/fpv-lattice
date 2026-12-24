import {AIR75_RATES,RATE_AXES,createAccelEstimator,createGame,createRotorVoice,loadCore,normalRates,paramsFor,rateBounds,washFrom} from './flight.js';
import {CHANNELS,createKeys,defaults,device,findPad,inputs,movedAxis,readPad} from './controls.js';
import {createFlyScene} from './fly-scene.js';

const $=id=>document.getElementById(id);
const say=text=>{$('message').textContent=text;};
const secs=t=>t<60?t.toFixed(2):`${Math.floor(t/60)}:${(t%60).toFixed(2).padStart(5,'0')}`;
const delta=d=>(d<0?'−':'+')+Math.abs(d).toFixed(2);

/* ---------- kept in this browser: settings, and the best run of each course ---------- */
const store={
  get(key){try{return JSON.parse(localStorage.getItem(key));}catch{return null;}},
  set(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{/* private browsing: it lasts until the page closes */}},
};
const saved=store.get('fpv-lattice')??{};
const within=(v,lo,hi,otherwise)=>Number.isFinite(v)?Math.max(lo,Math.min(hi,v)):otherwise;
const S={cam:within(saved.cam,0,60,20),fov:within(saved.fov,70,150,110),volume:within(saved.volume,0,1,0.5),
  rates:normalRates(saved.rates??AIR75_RATES),pads:saved.pads??{}};
const save=()=>store.set('fpv-lattice',S);
const mapOf=pad=>S.pads[pad.id]??=defaults(pad);

/* ---------- sound ---------- */
let audio=null,rotor=null;const accel=createAccelEstimator();
function wake(){
  if(!audio&&window.AudioContext){
    audio=new AudioContext();
    rotor=createRotorVoice(audio,audio.destination,paramsFor({}));
  }
  audio?.resume();
}
function beep(tone,length=0.12,after=0){
  if(!audio||!S.volume)return;
  const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+after;
  o.frequency.value=tone;g.gain.setValueAtTime(0.08*S.volume*2,t);g.gain.exponentialRampToValueAtTime(0.0001,t+length);
  o.connect(g).connect(audio.destination);o.start(t);o.stop(t+length);
}
function hum(state,on,dt){
  if(!rotor)return;
  rotor.setVolume(S.volume);
  if(!on){accel.reset();rotor.update({on:false,thrust:0,alpha:[0,0,0],yawRate:0,wash:0},dt);return;}
  const [ox,oy,oz]=state.omega,[x,y,z,w]=state.q,[vx,vy,vz]=state.vel;
  const up=vx*2*(x*y-w*z)+vy*(1-2*(x*x+z*z))+vz*2*(y*z+w*x);
  rotor.update({on:true,thrust:state.thrust,alpha:accel.update([-oz,-ox,-oy],dt),yawRate:-oy,wash:washFrom(up,state.thrust)},dt);
}

/* ---------- the run ---------- */
const GAP=0.25;          // s: a longer frame ends a run (a hidden tab, say); every shorter one is flown in full, so the clock is true
const EDGE=[0.92,0.8];   // how far out the marker goes, with room for its words
let game,scene,course,core,bestKey,keys=createKeys();
let flying=false,setting=false,kind='',flownBy='',last=0,pressed=true,noteUntil=0;

/* A best belongs to the course as built, so changing one under the same name starts it again. */
function courseKey(){
  const raw=new TextEncoder().encode(JSON.stringify([course.beams,course.panels,course.targets,course.start]));
  let h=2166136261;for(const b of raw)h=Math.imul(h^b,16777619)>>>0;
  return h.toString(36);
}
const best=()=>store.get(`best:${bestKey}:${kind}`);
const inputKind=()=>findPad()?'radio':'keyboard';

function note(text,seconds=2){$('note').textContent=text;noteUntil=performance.now()+1000*seconds;}
function restart(){
  game.restart();keys.reset();kind=inputKind();flownBy=device(findPad());
  scene.mark(game.flown,false);
  $('split').textContent='';$('note').textContent='';$('card').hidden=true;$('hud').hidden=false;
  flying=true;last=performance.now();
}
function card(title,text,go,splits=[]){
  $('title').textContent=title;$('text').textContent=text;$('go').textContent=go;
  $('splits').replaceChildren(...splits.map((t,i)=>Object.assign(document.createElement('li'),{textContent:`${i+1}: ${secs(t)}`})));
  $('card').hidden=false;$('go').focus({preventScroll:true});
}
function finish(){
  flying=false;$('marker').hidden=true;
  const was=best(),time=game.time;
  if(!was||time<was.time)store.set(`best:${bestKey}:${kind}`,{time,splits:game.splits});
  [523,659,784,1047].forEach((f,i)=>beep(f,0.2,i*0.12));
  const crashes=game.crashes?` with ${game.crashes} crash${game.crashes>1?'es':''}`:'';
  const against=!was?'Your first time on this course.':time<was.time?`Your best yet, by ${(was.time-time).toFixed(2)} s.`:`Your best is ${secs(was.time)}.`;
  card(secs(time)+' s',`All ${game.flown.length} gates${crashes}. ${against}`,'Fly again',game.splits);
}
function happened(e){
  if(e.type==='start'){scene.mark(game.flown,true);beep(880,0.2);}
  else if(e.type==='gate'){
    scene.mark(game.flown,true);beep(660);
    const then=best()?.splits?.[e.n-1],el=$('split');
    el.textContent=then===undefined?secs(e.time):delta(e.time-then);
    el.className=then===undefined?'':e.time<then?'faster':'slower';
  }
  else if(e.type==='finish')finish();
  else if(e.type==='crash'){beep(140,0.3);note(game.started&&!game.finished?'Crash. Back a second.':'Crash. Back to the launch.');}
  else beep(e.type==='knock'?220:300,0.05);
}
/* A ring on the nearest gate still to fly, or START; at the screen's edge, filled, when it is out of view. */
function point(){
  const at=game.state.pos,away=g=>Math.hypot(g.x-at[0],g.y-at[1],g.z-at[2]),m=$('marker');
  const left=game.started?course.targets.map((g,i)=>({...g,name:i+1})).filter((_,i)=>!game.flown[i]):[{...scene.start,name:'START'}];
  m.hidden=!left.length;if(!left.length)return;
  const g=left.reduce((a,b)=>away(b)<away(a)?b:a);
  let {x,y,toX,toY}=scene.where(g);
  const [wide,tall]=EDGE,off=Math.abs(x)>wide||Math.abs(y)>tall;
  if(off){const k=1/Math.max(Math.abs(toX)/wide,Math.abs(toY)/tall);x=toX*k;y=toY*k;}
  m.classList.toggle('off',off);
  m.style.transform=`translate(${(x+1)/2*innerWidth}px,${(1-y)/2*innerHeight}px)`;
  m.firstElementChild.textContent=`${g.name} · ${away(g).toFixed(away(g)<10?1:0)} m`;
}
function frame(now){
  requestAnimationFrame(frame);
  const gap=(now-last)/1000,dt=Math.min(GAP,Math.max(0,gap)),pad=findPad(),map=pad&&mapOf(pad);last=now;
  if(setting){showSticks(pad,map);hum(game.state,false,dt);return;}
  const down=!!pad?.buttons[map.restart]?.pressed;
  if(down&&!pressed){if(flying||!$('card').hidden)begin();}
  pressed=down;
  if(flying&&gap>GAP&&game.started&&!game.finished){restart();note('That took too long to draw, so the run starts again.',4);}
  if(flying&&device(pad)!==flownBy){restart();note(pad?`${pad.id} flies now.`:'The radio is gone. The keyboard flies now.',4);}
  if(flying){
    const sticks=pad?readPad(pad,map):keys.read(dt);
    for(const e of game.step(sticks,dt))happened(e);
    if(flying&&!game.armed)note('Lower the throttle to arm',0.2);
    if(now>noteUntil)$('note').textContent='';
    $('clock').textContent=secs(game.time);
    $('gates').textContent=`${game.splits.length} / ${game.flown.length}`;
  }
  hum(game.state,flying&&game.armed,dt);
  scene.draw(game.pose,S);
  if(flying)point();
}
function begin(){if(setting)return;wake();restart();}

/* ---------- settings ---------- */
let waiting=null; // {name, before}: the channel being set by moving its stick
function showSticks(pad,map){
  $('pad').textContent=pad?pad.id:'No radio seen. Plug it in and move a stick. Until then the keyboard flies.';
  if(($('axes').dataset.pad??'')!==(pad?.id??''))axisRows(pad,map);
  if(!pad)return;
  const now=readPad(pad,map);
  for(const [name] of CHANNELS)$('m-'+name).value=name==='thr'?2*now.thr-1:now[name];
  if(waiting){
    const moved=movedAxis(waiting.before,inputs(pad));
    if(moved){map[waiting.name]=moved;waiting=null;save();axisRows(pad,map);}
  }
}
function axisRows(pad,map){
  $('axes').dataset.pad=pad?.id??'';waiting=null;
  if(!pad){$('axes').replaceChildren();return;}
  const rows=CHANNELS.map(([name,title,way])=>{
    const tr=document.createElement('tr'),n=pad.axes.length;
    const choices=inputs(pad).map((_,i)=>`<option value="${i}">${i<n?`Axis ${i+1}`:`Button ${i-n+1}`}</option>`).join('');
    tr.innerHTML=`<th>${title}</th><td><meter id="m-${name}" min="-1" max="1" aria-label="${title} now"></meter></td>
      <td><select aria-label="${title} axis">${choices}</select></td><td><label><input type="checkbox"> Reverse</label></td><td><button type="button">Set</button></td>`;
    const [select,reverse,set]=[tr.querySelector('select'),tr.querySelector('input'),tr.querySelector('button')];
    select.value=map[name].i;reverse.checked=map[name].inv;
    select.onchange=()=>{map[name].i=+select.value;save();};
    reverse.onchange=()=>{map[name].inv=reverse.checked;save();};
    set.onclick=()=>{
      const pad=findPad();if(!pad)return; // as the sticks are now, not as they were when this row was made
      waiting={name,before:inputs(pad)};set.textContent=`Push it ${way}…`;
    };
    return tr;
  });
  const tr=document.createElement('tr');
  tr.innerHTML=`<th>Restart</th><td colspan="4"><select aria-label="Restart button"><option value="-1">No button (R on the keyboard)</option>${pad.buttons.map((_,i)=>`<option value="${i}">Button ${i+1}</option>`).join('')}</select></td>`;
  const select=tr.querySelector('select');select.value=map.restart;select.onchange=()=>{map.restart=+select.value;save();};
  $('axes').replaceChildren(...rows,tr);
}
/* Rates as the Betaflight configurator writes them: Actual in degrees a second, Betaflight as plain numbers; expo 0 to 1. */
const FIELDS={ACTUAL:[['rc_rate','Centre, °/s',10],['srate','Max, °/s',10],['expo','Expo',0.01]],
  BETAFLIGHT:[['rc_rate','RC rate',0.01],['srate','Super rate',0.01],['expo','Expo',0.01]]};
function rateRows(){
  const {type}=S.rates,fields=FIELDS[type];$('type').value=type;
  const head=document.createElement('tr');head.innerHTML='<th></th>'+fields.map(([,title])=>`<th>${title}</th>`).join('');
  $('rates').replaceChildren(head,...RATE_AXES.map(name=>{
    const tr=document.createElement('tr');tr.innerHTML=`<th>${name[0].toUpperCase()+name.slice(1)}</th>`;
    for(const [field,title,unit] of fields){
      const [lo,hi]=rateBounds(type,field),input=document.createElement('input'),key=`${name}_${field}`,show=v=>+(v*unit).toFixed(2);
      Object.assign(input,{type:'number',min:show(lo),max:show(hi),step:unit,value:show(S.rates[key])});
      input.setAttribute('aria-label',`${name} ${title}`);
      input.onchange=()=>{
        if(!Number.isNaN(input.valueAsNumber))S.rates=normalRates({...S.rates,[key]:input.valueAsNumber/unit});
        input.value=show(S.rates[key]);save();
      };
      tr.insertCell().append(input);
    }
    return tr;
  }));
}
$('type').onchange=e=>{S.rates=normalRates({type:e.target.value});save();rateRows();};
$('stock').onclick=()=>{S.rates=normalRates(AIR75_RATES);save();rateRows();};
for(const id of ['cam','fov','volume']){
  const input=$(id);
  input.onchange=()=>{S[id]=within(input.valueAsNumber,+input.min,+input.max,S[id]);input.value=S[id];save();};
}
/* Opening the settings ends the run: there is no pause to think in. */
function settings(){
  if(setting)return;
  setting=true;flying=false;$('hud').hidden=true;
  for(const id of ['cam','fov','volume'])$(id).value=S[id];
  rateRows();delete $('axes').dataset.pad;$('settings').showModal();
}
$('settings').addEventListener('close',()=>{
  waiting=null;game=createGame(core,course,S.rates);scene.mark(game.flown,false);ready();setting=false;
});

function ready(){
  const pad=findPad(),b=store.get(`best:${bestKey}:${inputKind()}`);
  card(course.name,`Fly through START, then all ${course.targets.length} gates in any order, from either side.${b?` Your best is ${secs(b.time)}.`:''}`,'Fly');
  $('input').textContent=pad?`Flying with ${pad.id}.`:
    'No radio seen: plug it in and move a stick. Or use the keyboard: W and S for throttle, A and D to turn, arrows to tilt.';
}
addEventListener('gamepadconnected',()=>{if(game&&!flying&&!setting&&!game.finished)ready();});
addEventListener('keydown',e=>{
  if(e.repeat&&e.target.closest?.('.card')){e.preventDefault();return;} // a key held since before the card came up doesn't press its button
  if(!game||e.repeat||setting||e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.code==='KeyR')begin();
  else if(e.code==='Escape'){e.preventDefault();settings();} // or the same key press closes them again
});
$('go').onclick=begin;
$('setup').onclick=settings;

/* ---------- loading ---------- */
async function load(){
  const name=new URLSearchParams(location.search).get('course')??'sample';
  const none='There is no course with that name.';
  if(!/^[a-z0-9-]+$/.test(name))return say(none);
  const [answer,wasm]=await Promise.all([fetch(`courses/${name}.json`),fetch('sim.wasm')]);
  if(!answer.ok)return say(none);
  if(!wasm.ok)throw new Error('sim.wasm: '+wasm.status);
  course=await answer.json();core=await loadCore(await wasm.arrayBuffer());
  bestKey=courseKey();
  document.title=`Fly ${course.name}`;$('look').href=`./?course=${name}`;
  game=createGame(core,course,S.rates);scene=createFlyScene($('view'),course);
  ready();say('');
  last=performance.now();requestAnimationFrame(frame);
}
load().catch(error=>{console.error(error);say('The course could not be loaded. Try the page again; it needs WebGL and WebAssembly.');});
