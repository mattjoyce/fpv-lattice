type Axis = readonly [number,number,number];
type HullSize = {width:number,height:number};
type Hull = {radius:number,halfHeight:number,up:Axis,vertical:number,plan:number};

const SOLID_PAD=0.5; // m, half the widest allowed quad
// A tilted disc can project more than its radius. Include that reach when filing solid candidates.
const HULL_REACH=0.56; // m, hypot(0.5, 0.25) rounded up, from the Quad settings limits

/* Support of a finite cylinder along a unit normal, given its dot product with the body up vector. */
function discSupport(radius:number,halfHeight:number,dot:number):number {
  const d=Math.min(1,Math.abs(dot));
  return radius*Math.sqrt(1-d*d)+halfHeight*d;
}
function discHull({width,height}:HullSize,up:Axis=[0,1,0]):Hull {
  const radius=Math.min(SOLID_PAD,width/2),halfHeight=height/2;
  const vertical=discSupport(radius,halfHeight,up[1]);
  // The largest support of any horizontal normal, whose |dot| ranges from 0 to hypot(up.x,up.z).
  const plan=discSupport(radius,halfHeight,Math.min(Math.hypot(up[0],up[2]),halfHeight/Math.hypot(radius,halfHeight)||0));
  return {radius,halfHeight,up,vertical,plan};
}
function hullPad(hull:Hull,nx:number,nz:number):number {
  return discSupport(hull.radius,hull.halfHeight,nx*hull.up[0]+nz*hull.up[2]);
}

export {SOLID_PAD,HULL_REACH,discSupport,discHull,hullPad};
export type {Hull,HullSize,Axis};
