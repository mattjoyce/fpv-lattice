import {expect,test} from 'bun:test';
import {createGame,loadCore,AIR75_RATES} from '../flight/index.ts';
import {PENALTY} from '../web/rules.js';
import {makeRun} from './make-run.js';
import {carried} from './pilot.js';

const course=await Bun.file('web/courses/sample.json').json(),wasm=await Bun.file('web/sim.wasm').arrayBuffer();
const REST={roll:0,pitch:0,yaw:0,thr:0};

/* One gate face in open air, so nothing is in the way. */
const open={beams:[],bounds:[-5,0,-30,5,10,-20],cell:[5,5,5],start:{x:0,z:0,h:0},targets:[
  {axis:'z',x:0,y:3,z:-20,size:2},{axis:'x',x:4,y:3,z:-25,size:2},{axis:'y',x:0,y:8,z:-25,size:2}]};
const fly=(game,seconds,sticks=REST)=>{const out=[];for(let t=0;t<seconds;t+=1/60)out.push(...game.step(sticks,1/60));return out;};

test('gates count in any order and from either side, once each, after START',()=>{
  const game=createGame(carried([
    [0,3,5],[9,3,5],[9,3,-10],[0,3,-10],[0,3,-22], // past START and through gate 1: not started, so nothing counts
    [9,3,-22],[9,3,5],[0,3,5],[0,3,-5],            // round again, through START
    [0,9,-5],[0,9,-25],[0,3,-25],                  // down through gate 3
    [8,3,-25],[0,3,-25],                           // gate 2, then back through it
    [0,3,-10],                                     // gate 1 from behind
  ]),open,AIR75_RATES);
  const got=fly(game,12);
  expect(got.map(e=>e.type+(e.i??''))).toEqual(['start','gate2','gate1','gate0','finish']);
  const times=got.filter(e=>e.type==='gate').map(e=>e.time);
  // 0.05 m a step is 25 m/s: START to gate 3 is 5 + 6 + 20 + 1 m.
  expect(times[0]).toBeCloseTo(32/25,2);
  expect(times).toEqual([...times].sort((a,b)=>a-b));
  expect(game.time).toBeCloseTo(times[2],9);
  const after=game.time;fly(game,1);expect(game.time).toBe(after);
});

test('a second of frames is a second on the clock, whatever the frame rate',()=>{
  for(const rate of [30,60,75,120,144,240,1000]){
    let steps=0;const core=carried([]),step=core.step;
    const game=createGame({...core,step(...a){steps++;return step(...a);}},open,AIR75_RATES);
    for(let i=0;i<10*rate;i++)game.step(REST,1/rate);
    expect(steps).toBe(5000);
  }
});

test('passing beside an opening counts nothing',()=>{
  const game=createGame(carried([[0,3,5],[0,3,-5],[1.2,3,-15],[1.2,3,-22]]),open,AIR75_RATES);
  expect(fly(game,5).map(e=>e.type)).toEqual(['start']);
});

test('a crash goes back about a second, costs two, keeps the gates, and START again clears them',()=>{
  const wall={...open,panels:[[0,-28,5,0.1,1,0,0,10]]};
  const route=[[0,3,5],[0,3,-40]],game=createGame(carried(route),wall,AIR75_RATES);
  const got=[];
  let before=0;
  while(!got.some(e=>e.type==='crash')){before=game.time;got.push(...game.step(REST,1/60));}
  expect(PENALTY).toBe(2);expect(game.time-before).toBeCloseTo(2+1/60,2);
  expect(got.map(e=>e.type)).toEqual(['start','gate','crash']);
  const [x,y,z]=game.state.pos;
  expect([x,y]).toEqual([0,3].map(v=>expect.closeTo(v,6)));
  expect(z).toBeGreaterThan(-28+20);expect(z).toBeLessThan(0);
  expect(game.crashes).toBe(1);expect(game.flown[0]).toBe(true);
  const t=game.time;route.length=0;game.step(REST,0.5);expect(game.time).toBeCloseTo(t+0.5,1);
  game.restart();expect([game.time,game.crashes,game.flown.some(Boolean)]).toEqual([0,0,false]);
});

test('the motors wait for the throttle to come down',async()=>{
  const game=createGame(await loadCore(wasm),course,AIR75_RATES),up={...REST,thr:0.8};
  fly(game,1,up);expect([game.armed,game.state.thrust]).toEqual([false,0]);
  fly(game,0.1);fly(game,1,up);expect(game.state.pos[1]).toBeGreaterThan(1);
});

test('the same sticks give the same flight at any frame rate, and dropping from height is a crash',async()=>{
  const run=async rate=>{
    const game=createGame(await loadCore(wasm),course,AIR75_RATES),got=[];
    for(let i=0;i<9*rate;i++)got.push(...game.step({...REST,pitch:i<2*rate&&i>=rate?0.2:0,thr:i<rate/2?0:i<2*rate?0.7:0},1/rate));
    return {got,pos:game.state.pos};
  };
  const slow=await run(50),fast=await run(250);
  expect(slow.pos).toEqual(fast.pos);
  expect(slow.got.map(e=>e.type)).toContain('crash');
});

/* Fly the real core to points in turn: enough of a pilot to show the sample can be flown, by turning the wanted push into rates. */
test('the real quad climbs, goes through START and flies through the lattice',async()=>{
  const game=createGame(await loadCore(wasm),course,AIR75_RATES),types=new Set();
  game.step(REST,0.1);
  const rot=([x,y,z,w],a)=>{const [i,j,k]=a,tx=2*(y*k-z*j),ty=2*(z*i-x*k),tz=2*(x*j-y*i);return [i+w*tx+y*tz-z*ty,j+w*ty+z*tx-x*tz,k+w*tz+x*ty-y*tx];};
  const goal=[[0,3.1,8],[0,3.1,-6],[0,2.6,-45]];
  for(let n=0;n<60*25&&goal.length;n++){
    const s=game.state,d=goal[0].map((v,i)=>v-s.pos[i]);
    if(Math.hypot(...d)<1){goal.shift();continue;}
    const l=Math.max(1,Math.hypot(...d)/5),want=d.map((v,i)=>2.5*(v/l-s.vel[i])),push=[want[0],want[1]+9.81,want[2]],size=Math.hypot(...push);
    const inv=[-s.q[0],-s.q[1],-s.q[2],s.q[3]],up=rot(inv,push.map(v=>v/size)),lift=Math.max(0,rot(s.q,[0,1,0]).reduce((a,v,i)=>a+v*push[i],0));
    const limit=v=>Math.max(-0.5,Math.min(0.5,v));
    for(const e of game.step({roll:limit(0.8*up[0]),pitch:limit(-0.8*up[2]),yaw:0,thr:Math.min(0.9,Math.max(0.06,0.33*lift/9.81))},1/60))types.add(e.type);
  }
  expect([...types]).toContain('start');
  expect(goal).toEqual([]); // it reached the far side of the lattice
});

test('web/flight.js is built from flight/ as it is now',async()=>{
  const built=await Bun.build({entrypoints:['flight/index.ts'],format:'esm',target:'browser'});
  expect((await built.outputs[0].text()).trim()===(await Bun.file('web/flight.js').text()).trim()).toBe(true); // if not: tools/build-flight.sh
});

test('drifting over START ever so slowly still leaves a path across it',()=>{
  const drift={hull:{width:0.1,height:0.05},airframe(){},knock(){},step(s){s.pos=[0,3.1,s.pos[2]>1e-5?Math.max(1e-5,s.pos[2]-0.02):s.pos[2]-2e-6];return null;}};
  const near={...open,targets:[{axis:'z',x:0,y:3,z:-1e-4,size:2}]},game=createGame(drift,near,AIR75_RATES); // 1 mm a second
  fly(game,10);
  const {start,path}=game.track,z=[];for(let i=3;i<path.length;i+=4)z.push(path[i]+(z.at(-1)??0));
  expect(z[start]).toBeGreaterThan(0);expect(z[start+1]).toBeLessThan(0);expect(z.at(-1)).toBeLessThan(-100);
});

test('the run the Go check is tested on is as the game records it now',async()=>{
  // if not: bun tests/make-run.js > internal/scores/testdata/run.json
  expect(makeRun(course)).toEqual(await Bun.file('internal/scores/testdata/run.json').json());
});
