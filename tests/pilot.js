/* A pilot for tests: a way round any course, and a core that carries the quad along it. */
import {facePlace} from '../web/layout.js';
import {startRing} from '../web/shape.js';

const OTHERS=[[1,2],[0,2],[0,1]];

/* Points from the launch through START and each gate in turn, from the middle of one cell to the next, never through a wall. The
   cells go one further out than the lattice on every side. */
export function routeFor(course){
  const n=course.size?[course.size,course.size,course.size]:[course.width,course.height,course.length];
  const [w,l,h]=course.cell,sides=[w,h,l],o=[course.bounds[0],course.lift,course.bounds[2]],ring=startRing(course);
  const walls=new Set(course.wall_faces),key=String;
  const middle=c=>c.map((v,i)=>o[i]+(v+0.5)*sides[i]);
  const faceId=(c,k,up)=>{const [a,b]=OTHERS[k];return `${'xyz'[k]}${c[k]+up}.${c[a]}.${c[b]}`;};
  const inside=c=>c.every((v,i)=>v>=-1&&v<=n[i]);
  function way(from,to){
    const came=new Map([[key(from),null]]),queue=[from];
    for(let c;(c=queue.shift());){
      if(key(c)===key(to)){const out=[];for(let x=c;x;x=came.get(key(x)))out.unshift(x);return out;}
      for(let k=0;k<3;k++)for(const up of [0,1]){
        const d=c.with(k,c[k]+2*up-1);
        if(inside(d)&&!came.has(key(d))&&!walls.has(faceId(c,k,up))){came.set(key(d),c);queue.push(d);}
      }
    }
    throw new Error('no way to a gate');
  }
  let at=[Math.floor(n[0]/2),0,n[2]]; // in front of the lattice
  const out=[[ring.x,ring.y,1.5*ring.r],[ring.x,ring.y,-1.5*ring.r],middle(at)];
  for(const g of course.targets){
    const f=facePlace(g.face),k='xyz'.indexOf(f.axis),high=[f.x,f.y,f.z].map(Math.floor),low=high.with(k,high[k]-1);
    const ways=[way(at,low),way(at,high)],first=ways[0].length<=ways[1].length?0:1;
    out.push(...ways[first].slice(1).map(middle),middle(first?low:high));at=first?low:high;
  }
  return out;
}

/* How far p is from the line between a and b. */
function off(p,a,b){
  const d=b.map((v,i)=>v-a[i]),l2=d.reduce((n,v)=>n+v*v,0)||1,t=Math.max(0,Math.min(1,p.reduce((n,v,i)=>n+(v-a[i])*d[i],0)/l2));
  return Math.hypot(...p.map((v,i)=>v-a[i]-d[i]*t));
}
/* A core that goes from point to point at speed m/s, taking up the leg it was on when a crash puts it back.
   crashAt(n) says whether step n is a crash. */
export function carried(route,speed=25,crashAt=()=>false){
  const been=[];let n=0,crashed=false;
  return {hull:{width:0.1,height:0.05},airframe(){},knock(){},
    step(s,_sticks,_p,_ground,dt,blocked){
      if(crashAt(++n)){crashed=true;return 'crash';}
      if(crashed)while(been.length>1&&off(s.pos,been.at(-1),route[0])>1e-6)route.unshift(been.pop());
      crashed=false;
      const to=route[0];if(!to)return null;
      const d=to.map((v,i)=>v-s.pos[i]),l=Math.hypot(...d),k=Math.min(1,speed*dt/l);
      s.vel=d.map(v=>v*k/dt);s.pos=s.pos.map((v,i)=>v+d[i]*k);
      if(k===1)been.push(route.shift());
      return blocked?.(...s.pos)?'crash':null;
    }};
}
