/* Flying into boxes: a tilted disc swept against beams and wall panels, and the way back out. */
import {PUSH_CLEAR} from './touch.ts';
import {hullPad} from './hull.ts';
import type {Axis,Hull} from './hull.ts';
type Footprint = readonly (readonly [number, number])[];

const ROOF_EPS=0.01;      // m; resting quads sit REST above a roof
/* Convex footprints wind with positive area x*z' - z*x': inside is left of every edge. */
function inFootprint(f:Footprint,x:number,z:number):boolean {
  for(let i=0,k=f.length;i<k;i++){const a=f[i],c=f[(i+1)%k]; if((c[0]-a[0])*(z-a[1])-(c[1]-a[1])*(x-a[0])<0)return false;}
  return true;
}
function footprintDist(f:Footprint,x:number,z:number):number {
  if(inFootprint(f,x,z))return 0;
  let best=Infinity;
  for(let i=0,k=f.length;i<k;i++){const a=f[i],c=f[(i+1)%k],ex=c[0]-a[0],ez=c[1]-a[1],L2=ex*ex+ez*ez||1;
    const t=Math.max(0,Math.min(1,((x-a[0])*ex+(z-a[1])*ez)/L2)); best=Math.min(best,Math.hypot(x-a[0]-ex*t,z-a[1]-ez*t));}
  return best;
}

/* Box solids: an oriented box with an underside and a top. [cx, cz, hx, hz, cos, sin, bottom, top]: the centre, the half-sizes along the box's
   own axes, the cosine and sine of its yaw (its own x axis is (cos, sin) in x, z), and the heights of its underside and top. */
type Box = readonly [number, number, number, number, number, number, number, number];
type Boxes = readonly Box[];
const HIT_WALL=1, HIT_CEILING=2, HIT_TOP=3; // boxHit's answers; 0 is clear

/* How far (x, z) lies outside the box along each of its axes; both are <= 0 inside the footprint. */
function boxOut(b:Box,x:number,z:number):[number,number] {
  const dx=x-b[0],dz=z-b[1];
  return [Math.abs(dx*b[4]+dz*b[5])-b[2],Math.abs(dz*b[4]-dx*b[5])-b[3]];
}
function inBox(b:Box,x:number,z:number):boolean {const o=boxOut(b,x,z); return o[0]<=0&&o[1]<=0;}
/* Distance on the ground from (x, z) to the box's footprint; 0 inside it. */
function boxDist(b:Box,x:number,z:number):number {const o=boxOut(b,x,z); return Math.hypot(Math.max(0,o[0]),Math.max(0,o[1]));}
type Push = [number, number, number, number, number, number];
/* Where the step from (x0, z0) to (x, z) first comes within pad of a convex footprint: [t, qx, qz, nx, nz], the fraction of the step,
   the footprint's point nearest there and the outward unit normal (a side's, or at a corner the radius of its rounded padding). This is
   the face the step entered by, which the end of the step alone cannot tell: a fast step can cross a corner's padding and end nearest
   the next side, whose normal points almost along the motion. null when the step starts within pad of the footprint already (it came
   in over the top or from under it, or was there before) or never comes that close. */
type Entry = [number, number, number, number, number];
function padEntry(f:Footprint,x0:number,z0:number,x:number,z:number,pad:number):Entry|null {
  if(footprintDist(f,x0,z0)<=pad)return null;
  const dx=x-x0,dz=z-z0,A=dx*dx+dz*dz; if(A<1e-18)return null;
  let best:Entry|null=null;
  for(let i=0,k=f.length;i<k;i++){const a=f[i],c=f[(i+1)%k],sx=c[0]-a[0],sz=c[1]-a[1],L2=sx*sx+sz*sz; if(L2<1e-18)continue;
    const L=Math.sqrt(L2),nx=sz/L,nz=-sx/L,dn=dx*nx+dz*nz; // outward: inside is left of each edge
    if(dn<0){ // moving toward this side: where it crosses the side's padded line, if that is within the side
      const t=((x0-a[0])*nx+(z0-a[1])*nz-pad)/-dn,s=((x0+dx*t-a[0])*sx+(z0+dz*t-a[1])*sz)/L2;
      if(t>=0&&t<=1&&s>=0&&s<=1&&(!best||t<best[0]))best=[t,a[0]+sx*s,a[1]+sz*s,nx,nz];
    }
    const ox=x0-a[0],oz=z0-a[1],B=ox*dx+oz*dz,disc=B*B-A*(ox*ox+oz*oz-pad*pad); // the corner a's rounded padding
    if(B<0&&disc>=0){const t=(-B-Math.sqrt(disc))/A;
      if(t>=0&&t<=1&&(!best||t<best[0])){const cx=ox+dx*t,cz=oz+dz*t,d=Math.hypot(cx,cz)||1; best=[t,a[0],a[1],cx/d,cz/d];}}
  }
  return best;
}
/* The way out for an entry: the end of the step moved out along the entry's normal to out beyond the footprint's supporting line there.
   The footprint is convex, so all of it lies behind that line and the answer is at least out from it; along the side, the step's
   slide is kept. */
function entryPush(e:Entry,x:number,y:number,z:number,out:number):Push {
  const [,qx,qz,nx,nz]=e,k=out-((x-qx)*nx+(z-qz)*nz);
  return [nx,0,nz,x+nx*k,y,z+nz*k];
}
/* A box's footprint as its four corners, wound as a prism's (positive area: the box's own axes are a rotation of x and z). */
function boxFootprint(b:Box):Footprint {
  const c=b[4],s=b[5],at=(u:number,v:number):[number,number]=>[b[0]+u*c-v*s,b[1]+u*s+v*c];
  return [at(-b[2],-b[3]),at(b[2],-b[3]),at(b[2],b[3]),at(-b[2],b[3])];
}
type BoxContact = {kind:number,push:Push};
type CornerEntry = {time:number,normal:Axis,plane:number};

/* A tilted cylinder's face pads alone can overstate clearance at an edge. Clip the same step
   against the separating axes of the box and an octagonal prism circumscribed around the disc.
   Its four radial face axes are also its four radial edge directions. The prism's excess over
   the cylinder is bounded by radius * (sec(pi/8) - 1): 4.2 mm for Air75 and 10.4 mm for 5-inch. */
function tiltedCorner(b:Box,hull:Hull,clearance:number,x0:number,y0:number,z0:number,
                      dx:number,dy:number,dz:number,enter:number,leave:number):CornerEntry|false|null {
  const [ux,uy,uz]=hull.up,h=Math.hypot(ux,uz);
  if(h<1e-12)return null; // the level rounded sweep already matches the cylinder
  const ax=uz/h,az=-ux/h,bx=uy*az,by=h,bz=-uy*ax;
  const S=Math.SQRT1_2,K=Math.SQRT2-1; // tan(pi/8)
  const sides:Axis[]=[hull.up,[ax,0,az],[bx,by,bz],[(ax+bx)*S,by*S,(az+bz)*S],[(ax-bx)*S,-by*S,(az-bz)*S]];
  const c=b[4],s=b[5],sx=x0-b[0],sz=z0-b[1],mid=(b[6]+b[7])/2;
  const clip=(x:number,y:number,z:number)=>{
    const length=Math.hypot(x,y,z);
    if(length<1e-12)return true; // parallel edges
    const nx=x/length,ny=y/length,nz=z/length;
    const a=Math.abs(nx*ax+nz*az), d=Math.abs(nx*bx+ny*by+nz*bz);
    const body=hull.radius*(Math.max(a,d)+K*Math.min(a,d))+hull.halfHeight*Math.abs(nx*ux+ny*uy+nz*uz);
    const box=b[2]*Math.abs(nx*c+nz*s)+b[3]*Math.abs(nz*c-nx*s)+(b[7]-b[6])/2*Math.abs(ny);
    const extent=box+body+clearance+1e-12;
    const start=sx*nx+(y0-mid)*ny+sz*nz, speed=dx*nx+dy*ny+dz*nz;
    if(speed===0)return Math.abs(start)<=extent;
    const t0=(-extent-start)/speed,t1=(extent-start)/speed,near=Math.min(t0,t1);
    if(near>enter){
      const sign=speed>0?-1:1;
      enter=near;
      entry={time:enter,normal:[sign*nx,sign*ny,sign*nz],plane:extent+sign*ny*mid};
    }
    leave=Math.min(leave,Math.max(t0,t1));
    return enter<=leave;
  };
  let entry:CornerEntry|null=null;
  for(const [x,y,z] of sides){
    if(!clip(x,y,z)||!clip(-s*y,s*x-c*z,c*y)||!clip(z,0,-x)||!clip(-c*y,c*x+s*z,-s*y))return false;
  }
  return entry;
}

/* Sweep the centre against the box expanded by the disc's support on its three axes.
   Clip to the rounded plan footprint and refine tilted edges with the prism sweep. */
function boxSweep(boxes:Boxes,x0:number,y0:number,z0:number,x:number,y:number,z:number,hull:Hull,
                  landable:boolean,clearance=0,allowExit=true):BoxContact|null {
  const dx=x-x0,dy=y-y0,dz=z-z0,low=Math.min(y0,y),high=Math.max(y0,y);
  const plan=hull.plan+clearance,vertical=hull.vertical+clearance;
  let first=Infinity,result:BoxContact|null=null;

  boxesLoop: for(const b of boxes){
    const bottom=b[6]-vertical,top=b[7]+vertical;
    if(high<bottom||low>top)continue;
    // The landable top belongs to ground contact, including a level slide along its edge.
    const overRoof=landable&&y0>=b[7]-ROOF_EPS;
    if(overRoof&&(y>=b[7]-ROOF_EPS||inBox(b,x,z)))continue;

    const c=b[4],s=b[5],sx=x0-b[0],sz=z0-b[1];
    const px=b[2]+hullPad(hull,c,s)+clearance,pz=b[3]+hullPad(hull,-s,c)+clearance;
    const axes=[
      [sx*c+sz*s,dx*c+dz*s,-px,px,c,0,s],
      [sz*c-sx*s,dz*c-dx*s,-pz,pz,-s,0,c],
      [y0,dy,bottom,top,0,1,0],
    ];
    let enter=0,leave=1,nearest=Infinity,nx=0,ny=0,nz=0,plane=0,inside=true;
    for(const [a,d,lo,hi,ax,ay,az] of axes){
      if(a<lo||a>hi)inside=false;
      if(d===0){if(a<lo||a>hi)continue boxesLoop;}
      else {
        const t0=(lo-a)/d,t1=(hi-a)/d,near=Math.min(t0,t1);
        if(near>enter){
          enter=near;
          const sign=d>0?-1:1;
          nx=ax*sign;ny=ay*sign;nz=az*sign;plane=sign*(d>0?lo:hi);
        }
        leave=Math.min(leave,Math.max(t0,t1));
        if(enter>leave||enter>=first)continue boxesLoop;
      }
      if(enter===0){
        const sign=a-lo<hi-a?-1:1,depth=sign<0?a-lo:hi-a;
        if(depth<nearest){
          nearest=depth;nx=ax*sign;ny=ay*sign;nz=az*sign;plane=sign*(sign<0?lo:hi);
        }
      }
    }

    const ax=x0+dx*enter,az=z0+dz*enter;
    if(boxDist(b,ax,az)>plan+1e-12){
      const edge=padEntry(boxFootprint(b),ax,az,x0+dx*leave,z0+dz*leave,plan);
      if(!edge)continue;
      enter+=(leave-enter)*edge[0];
      if(enter>=first)continue;
      const [,qx,qz,ex,ez]=edge;
      nx=ex;ny=0;nz=ez;plane=(qx-b[0])*nx+(qz-b[1])*nz+plan;
    }

    const corner=tiltedCorner(b,hull,clearance,x0,y0,z0,dx,dy,dz,enter,Math.min(leave,first));
    if(corner===false)continue;
    if(corner){
      enter=corner.time;
      if(enter>=first||boxDist(b,x0+dx*enter,z0+dz*enter)>plan+1e-12)continue;
      [nx,ny,nz]=corner.normal;plane=corner.plane;
    }

    if(inside&&enter===0){
      const out=boxOut(b,x0,z0),dist=Math.hypot(Math.max(0,out[0]),Math.max(0,out[1]));
      if(dist>0&&plan-dist<nearest){
        nx=0;nz=0;ny=0;
        if(out[0]>0)nx=(sx*c+sz*s<0?-1:1)*out[0]/dist;
        if(out[1]>0)nz=(sz*c-sx*s<0?-1:1)*out[1]/dist;
        const wx=nx*c-nz*s,wz=nx*s+nz*c;
        const edge:Entry=[0,x0-dist*wx,z0-dist*wz,wx,wz];
        const push=entryPush(edge,x,y,z,plan+PUSH_CLEAR);
        if(allowExit&&dx*edge[3]+dz*edge[4]>plan-dist)continue;
        first=0;result={kind:HIT_WALL,push};
        break;
      }
      // A changed attitude can begin overlapped. Permit a step out through its nearest face.
      if(allowExit&&dx*nx+dy*ny+dz*nz>nearest)continue;
    }

    // A vertical descent just outside a landable roof does not hit its top.
    const horizontalFace=Math.abs(ny)>Math.hypot(nx,nz);
    if(overRoof&&horizontalFace&&ny>0&&dx===0&&dz===0)continue;
    const end=(x-b[0])*nx+y*ny+(z-b[1])*nz;
    const move=plane+PUSH_CLEAR-end;
    first=enter;
    result={kind:horizontalFace?(ny<0?HIT_CEILING:HIT_TOP):HIT_WALL,push:[nx,ny,nz,x+nx*move,y+ny*move,z+nz*move]};
    if(first===0)break;
  }
  return result;
}

/* What the step from (x0, y0, z0) to (x, y, z) hits first, with the way out, or null. */
function boxContact(boxes:Boxes,x0:number,y0:number,z0:number,x:number,y:number,z:number,hull:Hull,clearance=0):BoxContact|null {
  return boxSweep(boxes,x0,y0,z0,x,y,z,hull,false,clearance,!clearance);
}

export {HIT_WALL, HIT_CEILING, HIT_TOP, boxContact};
export type {Box, Boxes, Push};
