import {AIR75_PID_TUNE} from './air75-tune.js';
import {ratesCLI} from './rates.js';
/* The Betaflight flight core (experimental). Betaflight 4.5.1's own control loop (rates, PID, filters, mixer, airmode)
   flying a physics model of a five-inch quad's motors, props, battery and airframe, compiled to WebAssembly by WebFPV
   (third_party/README.md), and a life-size Air75 II class whoop (airframe()). This module wraps
   that module's ABI as one step(). No DOM, no globals: the page instantiates the module and hands its exports in.

   Frames. The module is z up, body x forward, y left; this trainer is y up and the nose points along -z. One rotation maps the
   two, for world vectors, body vectors and the quaternion's vector part alike: theirs (X, Y, Z) = ours (-z, -x, y).
   Sticks. Roll and yaw mean the same in both; the module's pitch +1 is nose up, this trainer's pitch +1 is nose down.
   Time. The module steps exactly 1 ms. step() carries the fraction of a millisecond over, so a frame's length never reaches the
   physics, only how many 1 ms steps it is.
   Who owns what. The module integrates the quad. This trainer still owns every surface: the ground and ceiling (contact.ts, as
   Flight.step) and anything solid (blocked). When either changes the state, or the page moves the quad (a reset, a respawn, a
   forgiving wall's bounce), the next step() sees that the state is not what the module left and writes it back: the pose, then
   the velocity (sim_rest zeroes velocity and rates; a zero-arm, zero-restitution contact against a surface moving at the wanted
   velocity sets the velocity exactly and no spin). Body rates the page writes are not carried over: they come back as zero,
   which Betaflight's PID then flies from. */
const STATE_DOUBLES=20;
/* The airframes the module can fly. id is the module's sim_set_airframe number. rpmFull is full throttle on a fresh pack, measured
   on the module, so thrust reads 0 to 1 on either. The drone supplies the tune and the pilot supplies the rate profile. */
const AIRFRAMES={
  '5in':{id:0,rpmFull:26000,tune:null,arm:0.0777817,armZ:0.020,hull:{width:0.25,height:0.08}},  // the five inch WebFPV was built around
  air75:{id:2,rpmFull:51955,tune:AIR75_PID_TUNE,arm:0.0265165,armZ:0.007,hull:{width:0.10,height:0.050}}, // Air75 II class 1S, life size
};
/* arm, armZ: where each motor's disc is, body axes (m: x and y the same, z above the CG), from the module's plant table, for the
   contact arm of a wall hit (knock). hull.width: the trainer's collision width for this airframe (the five inch keeps QUAD.width's
   0.25 m; the Air75 II is 75 mm motor to motor plus 40 mm props). The resting height is the module's own hull on its own ground. */
/* The ground. The module solves its own ground plane every 1 ms, with friction and tip over (WebFPV's values). A touchdown
   is judged as contact.ts judges one, on the speed and attitude just before it, so a crash is the same crash in both models. */
const GROUND_MU=0.6, GROUND_E=0;
const CRASH_SINK=6, CRASH_SPEED=9, CRASH_TILT=0.35, CRASH_TILT_SPEED=2; // as contact.ts
const SLOPE_H=0.2;           // m either side for the ground's slope under the quad
const GROUND_NEAR=20;        // m: further above the ground than this the plane is lowered out of the way (off), so flight up
                             // there is the module's free air, bit for bit (its ground effect reads the plane at any height)
const SLOPE_MAX=1;           // a slope steeper than 45 degrees is a step (a box edge, a roof's side), not ground: the plane stays level
const WALL_MU=0.3;           // friction of a wall or pole hit
const RESTITUTION=0.2;       // as touch.ts
const STRIKE_MAX=0.28, STRIKE_SPEED=12; // WebFPV: a hit takes up to 28% of rotor speed, all of it at 12 m/s into the surface
const UPSIDE_DOWN_T=1.5;     // s lying still and not upright before auto reset calls it a crash
const TURTLE_AIR_T=0.15;     // s off the ground before turtle drops out: crashflip in the air makes the module diverge
const OMEGA_MAX=150;         // rad/s: past this the module has diverged; the step is a crash and the next a fresh controller
/* The realism switches (sim_set_realism bits): the trainer's settings that turn them on. All off is the module as before. */
const REALISM=[['bfWash',8],['bfThrust',1|32|64],['bfPack',16],['bfGround',4]];
function realismMask(p){let m=0;for(const [k,b] of REALISM)if(+p[k])m|=b;return m;}
const JUMP=1;                // m: the page moving the quad further than this in one go is a reset, so the controller starts afresh
const EPS=1e-9;

function toTheirs(x,y,z){return [-z,-x,y];}
function toOurs(X,Y,Z){return [-Y,Z,-X];}
function rot(q,v){const x=q[0],y=q[1],z=q[2],w=q[3],tx=2*(y*v[2]-z*v[1]),ty=2*(z*v[0]-x*v[2]),tz=2*(x*v[1]-y*v[0]);return [v[0]+w*tx+(y*tz-z*ty),v[1]+w*ty+(z*tx-x*tz),v[2]+w*tz+(x*ty-y*tx)];}
function qnorm(q){const l=Math.hypot(q[0],q[1],q[2],q[3])||1;return [q[0]/l,q[1]/l,q[2]/l,q[3]/l];}
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));

function createBfCore(e){
  if(typeof e?.sim_abi_version!=='function'||e.sim_abi_version()!==1)throw new Error('bfcore: not a version 1 sim module');
  const stPtr=e.malloc(STATE_DOUBLES*8);
  let key=null,tMs=0,acc=0,frame=AIRFRAMES['5in'];
  let groundOn=false,grounded=false,airT=0,stillT=0,turtle=false,turtleDone=false,diverged=false;
  const last={pos:[0,0,0],vel:[0,0,0],q:[0,0,0,1],omega:[0,0,0],thrust:0};
  const raw=()=>{e.sim_state(stPtr);return new Float64Array(e.memory.buffer,stPtr,STATE_DOUBLES);};

  function init(text){
    const p=e.malloc(text.length+1),bytes=new Uint8Array(e.memory.buffer,p,text.length);
    for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i)&0x7f;
    const rc=e.sim_init(p,text.length);e.free(p);
    if(rc!==0)throw new Error('bfcore: sim_init failed, code '+rc);
  }
  /* Rates, gravity and air from the trainer's settings. A change re-initialises the controller (Betaflight reads its config once),
     so it happens only when one of them moves. Gravity and air are clamped to the ranges the module accepts. */
  function configure(p){
    const rates=p.rateProfile;
    const mask=realismMask(p),k=[frame.id,...Object.values(rates),p.grav,p.drag,mask].join('|');
    if(k===key)return false;
    if(e.sim_set_airframe(frame.id)!==0)throw new Error('bfcore: this module has no airframe '+frame.id);
    init((frame.tune||'')+ratesCLI(rates));
    e.sim_set_gravity(clamp(p.grav??1,0.5,2));
    e.sim_set_air(clamp(p.drag??1,0.5,2));
    if(e.sim_set_realism(mask)!==0)throw new Error('bfcore: the module refused realism '+mask);
    key=k;tMs=0;acc=0;last.thrust=-1; // forces the next step to write the pose back
    return true;
  }
  /* Write the trainer's state into the module where it differs from what the module left. */
  function sync(s){
    const dp=Math.hypot(s.pos[0]-last.pos[0],s.pos[1]-last.pos[1],s.pos[2]-last.pos[2]);
    const dq=Math.abs(s.q[0]-last.q[0])+Math.abs(s.q[1]-last.q[1])+Math.abs(s.q[2]-last.q[2])+Math.abs(s.q[3]-last.q[3]);
    const dv=Math.hypot(s.vel[0]-last.vel[0],s.vel[1]-last.vel[1],s.vel[2]-last.vel[2]);
    const dw=Math.hypot(s.omega[0]-last.omega[0],s.omega[1]-last.omega[1],s.omega[2]-last.omega[2]);
    const reset=last.thrust<0||dp>JUMP||(s.thrust===0&&last.thrust>0);
    if(!reset&&dp<EPS&&dq<EPS&&dv<EPS&&dw<EPS)return;
    if(reset){e.sim_reset();tMs=0;acc=0;grounded=false;stillT=0;setTurtle(false);}
    const P=toTheirs(s.pos[0],s.pos[1],s.pos[2]),Q=qnorm(s.q),V=toTheirs(Q[0],Q[1],Q[2]);
    e.sim_set_pose(P[0],P[1],P[2],Q[3],V[0],V[1],V[2]);
    if(reset||dv>EPS||dw>EPS){
      e.sim_rest();
      const u=toTheirs(s.vel[0],s.vel[1],s.vel[2]),L=Math.hypot(u[0],u[1],u[2]);
      if(L>EPS)e.sim_contact_at(u[0]/L,u[1]/L,u[2]/L,0,0,P[0],P[1],P[2],u[0],u[1],u[2],0,0,0);
    }
  }
  function read(s){
    const r=raw();
    const p=toOurs(r[1],r[2],r[3]),v=toOurs(r[4],r[5],r[6]),qv=toOurs(r[8],r[9],r[10]),w=toOurs(r[11],r[12],r[13]);
    s.pos[0]=p[0];s.pos[1]=p[1];s.pos[2]=p[2];s.vel[0]=v[0];s.vel[1]=v[1];s.vel[2]=v[2];
    s.q=[qv[0],qv[1],qv[2],r[7]];s.omega[0]=w[0];s.omega[1]=w[1];s.omega[2]=w[2];
    let m=0;for(let i=14;i<18;i++)m+=r[i]*r[i];
    s.thrust=Math.min(1,m/4/(frame.rpmFull*frame.rpmFull));
  }
  function remember(s){
    for(let i=0;i<3;i++){last.pos[i]=s.pos[i];last.vel[i]=s.vel[i];last.omega[i]=s.omega[i];}
    last.q=s.q.slice();last.thrust=s.thrust;
  }
  /* Turtle: Betaflight's crashflip, on while the pilot holds the turtle button and the quad is on the ground. I-term is dumped on
     both edges (WebFPV's dumpTurtleIterm: on then off), so a PID wound up in the crash does not yank the quad when it lets go. */
  function setTurtle(on){
    if(on===turtle)return;
    turtle=on;
    if(on){e.sim_set_crashflip(1);e.sim_set_crashflip(0);e.sim_set_crashflip(1);}
    else{e.sim_set_crashflip(0);e.sim_set_crashflip(1);e.sim_set_crashflip(0);}
  }
  /* The ground under (x, z) as the module's plane: the height there and the slope from SLOPE_H either side. */
  function setGround(groundY,x,y,z){
    const gy=groundY(x,z);
    if(y-gy>GROUND_NEAR){if(groundOn){e.sim_set_ground(0,0,0,1,0,0,0,GROUND_MU,GROUND_E);groundOn=false;}return [0,0,1];}
    groundOn=true;
    let gx=(groundY(x+SLOPE_H,z)-groundY(x-SLOPE_H,z))/(2*SLOPE_H),gz=(groundY(x,z+SLOPE_H)-groundY(x,z-SLOPE_H))/(2*SLOPE_H);
    if(!(Math.abs(gx)<=SLOPE_MAX&&Math.abs(gz)<=SLOPE_MAX))gx=gz=0;
    const L=Math.hypot(gx,1,gz),n=toTheirs(-gx/L,1/L,-gz/L),P=toTheirs(x,gy,z);
    e.sim_set_ground(1,n[0],n[1],n[2],P[0],P[1],P[2],GROUND_MU,GROUND_E);
    return n;
  }
  /* Same contract as Flight.step: advance dt seconds, return 'crash' or null. The module owns the ground: it lands, slides, tips
     over and lies upside down there. A touchdown too hard (as contact.ts judges one) is a crash. inp.turtle holds crashflip. */
  function step(s,inp,p,groundY,dt,blocked){
    configure(p);sync(s);diverged=false;
    const n0=setGround(groundY,s.pos[0],s.pos[1],s.pos[2]),gy0=groundY(s.pos[0],s.pos[2]);
    acc+=dt*1000;const n=Math.floor(acc+1e-6);acc-=n; // the tolerance keeps a sum of frame times like 999.9999999 ms a whole 1000
    const roll=clamp(inp.roll,-1,1),pitch=-clamp(inp.pitch,-1,1),yaw=clamp(inp.yaw,-1,1),thr=clamp(inp.thr,0,1);
    let ev=null,r=raw();
    for(let i=0;i<n;i++){
      const vx=r[4],vy=r[5],vz=r[6],qx=r[8],qy=r[9],qz=r[10],qw=r[7];
      e.sim_input(tMs/1000,roll,pitch,yaw,thr);e.sim_step(1);tMs++;
      const gc=e.sim_ground_contacts()>0;r=raw();
      if(gc&&!grounded&&!ev){
        /* Touchdown: closing speed and tilt against the ground's normal, before the step that touched. */
        const sp=Math.hypot(vx,vy,vz),sink=-(vx*n0[0]+vy*n0[1]+vz*n0[2]);
        const bz=[2*(qx*qz+qw*qy),2*(qy*qz-qw*qx),1-2*(qx*qx+qy*qy)],upN=bz[0]*n0[0]+bz[1]*n0[1]+bz[2]*n0[2];
        if(sink>CRASH_SINK||(upN<CRASH_TILT&&sp>CRASH_TILT_SPEED)||sp>CRASH_SPEED)ev='crash';
      }
      grounded=gc;
      if(gc)airT=0;else airT+=0.001;
    }
    read(s);
    const w=Math.hypot(s.omega[0],s.omega[1],s.omega[2]);
    if(!(w<OMEGA_MAX)||!isFinite(s.pos[0]+s.pos[1]+s.pos[2]+s.vel[0]+s.vel[1]+s.vel[2])){
      /* The module diverged (a crashflip in the air, say): a crash, the quad put back as it was, and a fresh controller next step. */
      for(let i=0;i<3;i++){s.pos[i]=last.pos[i];s.vel[i]=0;s.omega[i]=0;}s.q=last.q.slice();s.thrust=0;
      last.thrust=-1;diverged=true;setTurtle(false);return 'crash';
    }
    /* The ceiling: no higher, and no faster upward; the spin is kept. */
    const top=gy0+p.ceiling;
    if(s.pos[1]>top){
      const P=toTheirs(s.pos[0],top,s.pos[2]),Q=qnorm(s.q),V=toTheirs(Q[0],Q[1],Q[2]);
      e.sim_set_pose(P[0],P[1],P[2],Q[3],V[0],V[1],V[2]);
      e.sim_contact_at(0,0,-1,0,0,P[0],P[1],P[2],0,0,0,0,0,0);
      read(s);
    }
    remember(s);
    /* Turtle: held by the pilot, on the ground and not already upright; it drops out in the air. */
    const up=rot(s.q,[0,1,0]),upright=up[0]*-n0[1]+up[1]*n0[2]+up[2]*-n0[0]; // our up against the ground's normal (theirs to ours)
    /* It lets go once the quad is back over, and waits for the button to come up before it will start again. */
    if(!inp.turtle)turtleDone=false;
    if(turtle&&upright>0.9)turtleDone=true;
    setTurtle(!!inp.turtle&&!turtleDone&&airT<TURTLE_AIR_T&&(turtle||upright<0.5));
    /* Lying still and not upright, with auto reset: a crash, as the quad is not going anywhere. */
    const sp=Math.hypot(s.vel[0],s.vel[1],s.vel[2]);
    stillT=grounded&&upright<0.5&&sp<0.3&&!turtle?stillT+dt:0;
    if(stillT>UPSIDE_DOWN_T&&p.afterCrash!=='turtle'){stillT=0;ev='crash';}
    if(blocked&&blocked(s.pos[0],s.pos[1],s.pos[2]))return 'crash';
    return ev;
  }
  /* A wall, pole or ceiling hit the page found (physics.js wallTouch): s is already out at the surface, n (ours) points out of it,
     vn m/s into it. The module takes the hit at the motor disc deepest into the surface, or the middle of those level with it, so
     an arm catching a pole spins the quad and a flat belly barely does; the rotors lose speed. */
  function knock(s,nx,ny,nz,vn){
    sync(s);
    const Q=qnorm(s.q),qT=toTheirs(Q[0],Q[1],Q[2]),qq=[qT[0],qT[1],qT[2],Q[3]],nT=toTheirs(nx,ny,nz),P=toTheirs(s.pos[0],s.pos[1],s.pos[2]);
    const discs=[[1,1],[1,-1],[-1,1],[-1,-1]].map(([a,b])=>rot(qq,[a*frame.arm,b*frame.arm,frame.armZ]));
    const d=discs.map(r=>r[0]*nT[0]+r[1]*nT[1]+r[2]*nT[2]),dmin=Math.min(...d),tol=0.25*frame.arm;
    const arm=[0,0,0];let k=0;
    discs.forEach((r,i)=>{if(d[i]<dmin+tol){arm[0]+=r[0];arm[1]+=r[1];arm[2]+=r[2];k++;}});
    e.sim_contact_at(nT[0],nT[1],nT[2],RESTITUTION,WALL_MU,P[0],P[1],P[2],0,0,0,arm[0]/k,arm[1]/k,arm[2]/k);
    if(vn>0)e.sim_prop_strike(STRIKE_MAX*Math.min(1,vn/STRIKE_SPEED));
    read(s);remember(s);
  }
  /* The motors and pack, for a readout or the sound: rpm[4] in Betaflight's motor order, volts, amps. */
  function telemetry(){const r=raw();return {rpm:[r[14],r[15],r[16],r[17]],volts:r[18],amps:r[19]};}
  /* Choose the airframe the next step flies ('5in' or 'air75'). A change re-initialises the module on that step. Returns the core,
     so a caller can pick and fly in one expression. */
  function airframe(name){const f=AIRFRAMES[name];if(!f)throw new Error('bfcore: no airframe '+name);if(f!==frame){frame=f;key=null;}return api;}
  const hullOf=name=>AIRFRAMES[name]?.hull??null; // an airframe's collision size without choosing it
  const api={step,configure,telemetry,airframe,hullOf,knock,
    get hull(){return frame.hull;},get turtle(){return turtle;},get diverged(){return diverged;},get grounded(){return grounded;}};
  return api;
}

export {createBfCore,toTheirs,toOurs,AIRFRAMES};
