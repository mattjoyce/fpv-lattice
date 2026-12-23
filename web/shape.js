/* Where a course's parts are, as plain numbers: no Three.js, so it can be tested on its own. */

/* The world axes a face's width and height lie along, by the axis it faces (the same as openingAxes in internal/lattice). */
const ACROSS={x:[2,1],y:[0,2],z:[0,1]};

/* The four corners of a width by height rectangle centred on a face, in order round it. */
export function faceCorners(face,width,height){
  const [a,b]=ACROSS[face.axis];
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>{
    const p=[face.x,face.y,face.z];p[a]+=u*width/2;p[b]+=v*height/2;
    return p;
  });
}

/* A flat band between two rectangles, as triangles. */
export const ringPositions=(outer,inner)=>[0,1,2,3].flatMap(i=>{
  const j=(i+1)%4;
  return [outer[i],outer[j],inner[j],outer[i],inner[j],inner[i]].flat();
});

/* The START ring stands on the start point. It shrinks with cells under 4 m, as the lattice's distance from it does. */
export function startRing({start,cell,cube}){
  const s=Math.min(1,Math.min(...(cell??[cube]))/4),r=2.5*s;
  return {x:start.x,y:r+0.6*s,z:start.z,r,h:start.h};
}

/* The points a view of the whole course must hold: the lattice's corners, down to the ground, and START's. */
export function coursePoints(course){
  const [x0,y0,z0,x1,y1,z1]=course.bounds,{x,y,z,r}=startRing(course),out=[];
  for(const px of [x0,x1])for(const py of [y0,y1])for(const pz of [z0,z1])out.push([px,py,pz]);
  for(const px of [x-r,x+r])for(const py of [0,y+r])out.push([px,py,z]);
  return out;
}

/* How far from target, along the unit vector out, a camera must stand to see every point. */
export function cameraDistance(points,target,out,fov,aspect){
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],flat=Math.hypot(out[0],out[2]);
  const right=[out[2]/flat,0,-out[0]/flat];
  const up=[out[1]*right[2],flat,-out[1]*right[0]];
  const tall=Math.tan(fov*Math.PI/360),wide=tall*aspect;
  return Math.max(...points.map(p=>{
    const d=p.map((v,i)=>v-target[i]);
    return dot(d,out)+Math.max(Math.abs(dot(d,right))/wide,Math.abs(dot(d,up))/tall);
  }));
}
