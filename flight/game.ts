import {PENALTY} from '../web/rules.js';
import {startRing} from '../web/shape.js';
import {boxContact} from './boxes.ts';
import type {Box} from './boxes.ts';
import {discHull} from './hull.ts';
import {touchClass,KNOCK,CRASH,PUSH_CLEAR,TOUCH_QUIET} from './touch.ts';

/* One pilot on one course: the quad, the beams, START, the gates and the clock. No page, no Three.js, no real time: the same course
   and sticks give the same flight.

   The clock starts through START, from the front, and stops when the last gate is flown. Gates are flown in any order, from either
   side. A crash puts the quad back where it was about a second before, with the clock running and PENALTY added to it; before START it
   goes back to the launch spot at no cost. After a restart nothing moves until the throttle has been down.

   step(sticks, seconds) flies on and returns what happened: {type: 'start' | 'gate' | 'finish' | 'crash' | 'touch' | 'knock'}, gate
   with i (its index), n (how many are flown) and time, finish with time. track is a finished run's flight path, for the score table. sticks are roll, pitch (forward +) and yaw, -1 to 1, and thr, 0 to 1. */
type Vec = [number,number,number];
type Quat = [number,number,number,number];
type Sticks = {roll:number,pitch:number,yaw:number,thr:number};
type Pose = {pos:Vec,q:Quat};
type State = Pose&{vel:Vec,omega:Vec,thrust:number};
type Gate = {axis:'x'|'y'|'z',x:number,y:number,z:number,size?:number,width?:number,height?:number};
type Course = {beams:Box[],panels?:Box[],targets:Gate[],bounds:number[],start:{x:number,z:number,h:number},cell?:number[],cube?:number};
export type Happening = {type:'start'|'crash'|'touch'|'knock'}|{type:'gate',i:number,n:number,time:number}|{type:'finish',time:number};

export const STEP=0.002;     // s of flight in one step
const LAUNCH_BACK=15;        // m behind START, for 4 m cells and up
const REST=0.06;             // m, the quad's centre above the ground when put down
const REWIND=1, KEEP=0.05;   // s: how far a crash goes back, and between the places kept for it
const AIR_CLEAR=0.5;         // m above the ground a place to go back to must be, for 4 m cells and up
const CEILING=20;            // m above the lattice
const SAMPLE=10, LEAD=5;     // steps: between the path's points, and how far its first and last lie beyond the lines they cross
const UNIT=1e-6;             // m, the path's grid: finer than a drifting quad moves over a line
const LONGEST=600;           // s of flying, penalties aside; a longer run keeps no path
const ARMED_THR=0.05;
const NEAR=1;                // m around the quad in which boxes are looked at; far more than one step
const AXES={x:0,y:1,z:2}, ACROSS={x:[2,1],y:[0,2],z:[0,1]};

const turn=([x,y,z,w]:Quat,a:number,b:number,c:number):Vec=>{
  const tx=2*(y*c-z*b),ty=2*(z*a-x*c),tz=2*(x*b-y*a);
  return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx];
};
/* The quad level, still facing the way it was. */
const level=(q:Quat):Quat=>{
  const [x,,z]=turn(q,0,0,-1),yaw=Math.hypot(x,z)>1e-2?Math.atan2(-x,-z):0;
  return [0,Math.sin(yaw/2),0,Math.cos(yaw/2)];
};
/* How far along the step from a to b it goes through the gate's opening, 0 to 1, or null. */
function through(g:Gate,a:Vec,b:Vec):number|null {
  const centre=[g.x,g.y,g.z],k=AXES[g.axis],from=a[k]-centre[k],to=b[k]-centre[k];
  if((from<0)===(to<0))return null;
  const t=from/(from-to),[u,v]=ACROSS[g.axis],off=(i:number)=>Math.abs(a[i]+(b[i]-a[i])*t-centre[i]);
  return off(u)<=(g.width??g.size!)/2&&off(v)<=(g.height??g.size!)/2?t:null;
}

export function createGame(core:any,course:Course,rates:object){
  const boxes=[...course.beams,...course.panels??[]],scale=Math.min(1,Math.min(...(course.cell??[course.cube!]))/4),start=startRing(course);
  const ahead=[Math.sin(start.h),-Math.cos(start.h)]; // START's forward, in x and z
  const launch:Vec=[start.x-ahead[0]*LAUNCH_BACK*scale,REST,start.z-ahead[1]*LAUNCH_BACK*scale];
  const params={rateProfile:rates,grav:1,drag:1,ceiling:course.bounds[4]+CEILING};
  const s:State={pos:[...launch],vel:[0,0,0],q:[0,0,0,1],omega:[0,0,0],thrust:0};
  let before:Pose={pos:[...launch],q:[0,0,0,1]},owed=0; // owed: steps, less than one
  let ticks=0,startAt:number|null=null,endAt:number|null=null,armed=false,crashes=0;
  let flown:boolean[]=[],splits:number[]=[],safe:{t:number,pos:Vec,q:Quat}[]=[],lastTouch={t:-1,cls:0};
  let path:{t:number,pos:Vec}[]=[],startsAt=0,jumps:number[]=[]; // jumps: the points a crash put it at
  core.airframe('air75');
  const size=core.hull;

  function put(pos:Vec,q:Quat){
    s.pos=[...pos];s.q=[...q];s.vel=[0,0,0];s.omega=[0,0,0];s.thrust=0; // no thrust tells the core to start afresh
    before={pos:[...pos],q:[...q]};
  }
  function restart(){
    put(launch,[0,Math.sin(-start.h/2),0,Math.cos(-start.h/2)]);
    owed=ticks=crashes=0;startAt=endAt=null;armed=false;
    flown=course.targets.map(()=>false);splits=[];safe=[];lastTouch={t:-1,cls:0};
    path=[];jumps=[];
  }
  const clock=()=>startAt===null?0:((endAt??ticks)-startAt)*STEP;

  const nearby=([x,y,z]:Vec)=>boxes.filter(b=>
    Math.abs(x-b[0])<b[2]+NEAR&&Math.abs(z-b[1])<b[3]+NEAR&&y>b[6]-NEAR&&y<b[7]+NEAR);

  /* The path of a run, for the server to check: the launch and the places a crash could go back to, then START, then a point every
     SAMPLE steps and either side of each gate. The points at START and the last gate lie LEAD steps beyond the line, on the same
     straight, so rounding can't put them on the wrong side of it. */
  const record=(t:number,pos:Vec)=>{if(t>path.at(-1)!.t)path.push({t,pos:[...pos]});};
  const beyond=(a:Vec,b:Vec,steps:number)=>b.map((v,i)=>v+(v-a[i])*steps) as Vec;
  function recordStart(a:Vec,b:Vec){
    path=[{t:0,pos:launch},...safe.map(p=>({t:Math.round(p.t/STEP),pos:p.pos})).filter(p=>p.t>0&&p.t<ticks-1-LEAD)];
    startsAt=path.length;
    record(ticks-1-LEAD,beyond(b,a,LEAD));record(ticks+LEAD,beyond(a,b,LEAD));
  }
  function track(){
    if(endAt===null||clock()-PENALTY*crashes>LONGEST)return null;
    let was=[0,0,0,0];
    return {start:startsAt,jumps:[...jumps],path:path.flatMap(({t,pos})=>{
      const now=[t,...pos.map(v=>Math.round(v/UNIT))],step=now.map((v,i)=>v-was[i]);was=now;
      return step;
    })};
  }
  /* Keep clear places in the air to go back to: about a second of them, or the last one before a stretch close to the beams. */
  function remember(near:Box[]){
    const t=ticks*STEP,[x,y,z]=s.pos;
    while(safe.length>1&&safe[1].t<=t-REWIND)safe.shift();
    if(t-(safe.at(-1)?.t??-1)<KEEP||y<AIR_CLEAR*scale||boxContact(near,x,y,z,x,y,z,discHull(size),PUSH_CLEAR))return;
    safe.push({t,pos:[x,y,z],q:level(s.q)});
  }
  /* Back along the way it came, to a place it has flown through. */
  function crash(out:Happening[]){
    out.push({type:'crash'});
    const back=safe[0],running=startAt!==null&&endAt===null;
    if(running)record(ticks,before.pos);
    if(startAt===null||!back){put(launch,[0,Math.sin(-start.h/2),0,Math.cos(-start.h/2)]);safe=[];}
    else {put(back.pos,back.q);safe=[{...back,t:ticks*STEP}];}
    if(running){crashes++;startAt!-=PENALTY/STEP;jumps.push(path.length);path.push({t:Math.max(ticks,path.at(-1)!.t),pos:[...s.pos]});} // as if it had started that much sooner
  }
  /* A graze or a gentle hit bounces, and the core takes the knock. False: it was a crash. */
  function bounce(hit:NonNullable<ReturnType<typeof boxContact>>,near:Box[],from:Vec,out:Happening[]){
    const [nx,ny,nz,px,py,pz]=hit.push,v=s.vel,into=-(v[0]*nx+v[1]*ny+v[2]*nz);
    let cls=touchClass(into,0);
    if(cls===CRASH&&into<0.75*Math.hypot(...v))cls=KNOCK;
    if(cls===CRASH)return false;
    const hull=discHull(size,turn(s.q,0,1,0)),clear=(p:Vec)=>p[1]>=0&&!boxContact(near,...from,...p,hull);
    const to=[[px,py,pz] as Vec,from].find(clear);
    if(!to)return false;
    s.pos=[...to];
    core.knock(s,nx,ny,nz,into);
    const t=ticks*STEP;
    if(t-lastTouch.t>=TOUCH_QUIET||cls>lastTouch.cls)out.push({type:cls===KNOCK?'knock':'touch'});
    lastTouch={t,cls};
    return true;
  }
  function score(a:Vec,b:Vec,out:Happening[]){
    if(startAt===null){
      const side=(p:Vec)=>(p[0]-start.x)*ahead[0]+(p[2]-start.z)*ahead[1],from=side(a),to=side(b);
      if(from<0&&to>=0){
        const t=from/(from-to),at=a.map((v,i)=>v+(b[i]-v)*t);
        if(Math.hypot(at[0]-start.x,at[1]-start.y,at[2]-start.z)<=start.r){startAt=ticks-1+t;out.push({type:'start'});recordStart(a,b);}
      }
      return;
    }
    if(endAt!==null)return;
    const passed=course.targets.map((g,i)=>({i,t:flown[i]?null:through(g,a,b)})).filter(p=>p.t!==null).sort((p,q)=>p.t!-q.t!);
    for(const {i,t} of passed){
      const time=(ticks-1+t!-startAt)*STEP;
      flown[i]=true;splits.push(time);
      out.push({type:'gate',i,n:splits.length,time});
      record(ticks-1,a);
      if(splits.length===flown.length){endAt=ticks-1+t!;record(ticks+LEAD,beyond(a,b,LEAD));out.push({type:'finish',time});}
      else record(ticks,b);
    }
    if(endAt===null&&ticks-path.at(-1)!.t>=SAMPLE&&ticks-path[startsAt].t<=LONGEST/STEP+2*SAMPLE)record(ticks,b);
  }
  function tick(sticks:Sticks,out:Happening[]){
    const from:Vec=[...s.pos],near=nearby(from);
    before={pos:from,q:[...s.q]};
    remember(near);
    ticks++;
    let hit:ReturnType<typeof boxContact>=null;
    const blocked=near.length?(x:number,y:number,z:number)=>!!(hit=boxContact(near,...from,x,y,z,discHull(size,turn(s.q,0,1,0)))):undefined;
    if(core.step(s,sticks,params,()=>0,STEP,blocked)==='crash'&&!(hit&&!core.diverged&&bounce(hit,near,from,out))){
      crash(out);
      return;
    }
    if(![...s.pos,...s.vel].every(Number.isFinite))throw new Error('the flight went out of range');
    score(from,s.pos,out);
  }
  function step(sticks:Sticks,seconds:number){
    const out:Happening[]=[];
    armed||=sticks.thr<ARMED_THR;
    if(!armed)return out;
    // The allowance keeps rounding from dropping a step when frames add up to a whole one.
    for(owed+=seconds/STEP;owed>=1-1e-6;owed--)tick(sticks,out);
    owed=Math.max(0,owed);
    return out;
  }
  restart();
  return {
    step,restart,
    /* Where to draw the quad: between the last two steps, by the time not flown yet. */
    get pose():Pose {
      const t=owed,mix=(a:number[],b:number[],sign=1)=>a.map((v,i)=>v+(sign*b[i]-v)*t);
      const same=before.q.reduce((n,v,i)=>n+v*s.q[i],0)<0?-1:1,q=mix(before.q,s.q,same),l=Math.hypot(...q);
      return {pos:mix(before.pos,s.pos) as Vec,q:q.map(v=>v/l) as Quat};
    },
    get state(){return s;},get flown(){return flown;},get splits(){return splits;},get crashes(){return crashes;},get armed(){return armed;},
    get track(){return track();},
    get time(){return clock();},get started(){return startAt!==null;},get finished(){return endAt!==null;},
  };
}
