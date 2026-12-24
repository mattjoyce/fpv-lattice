/* A small flat picture of a layout: the lattice's cells as thin lines, its walls and its gates, seen from the front right and above. */
import {faceCorners} from './shape.js';

const LINE='#4a626e', WALL='rgba(167,112,103,.6)', GATE='#ffb547', GATE_FILL='rgba(255,181,71,.22)';
const OTHERS=[[1,2],[0,2],[0,1]];

/* The middle of the face called id in unit cells, as "y2.0.1": its axis, its plane, then its cell along each other axis. */
export function facePlace(id){
  const k='xyz'.indexOf(id[0]),[plane,...cell]=id.slice(1).split('.').map(Number),at=[0,0,0];
  at[k]=plane;OTHERS[k].forEach((o,i)=>{at[o]=cell[i]+0.5;});
  return {axis:id[0],x:at[0],y:at[1],z:at[2]};
}
const flat=([x,y,z])=>[0.87*x-0.5*z,-y+0.25*x+0.43*z];

export function drawLayout(canvas,{size,gates,walls=[]}){
  const c=canvas.getContext('2d'),[nx,ny,nz]=size,corners=[0,nx].flatMap(x=>[0,ny].flatMap(y=>[0,nz].map(z=>flat([x,y,z]))));
  const [xs,ys]=[0,1].map(i=>corners.map(p=>p[i])),[x0,x1,y0,y1]=[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
  const k=0.92*Math.min(canvas.width/(x1-x0),canvas.height/(y1-y0));
  const place=p=>{const [x,y]=flat(p);return [canvas.width/2+k*(x-(x0+x1)/2),canvas.height/2+k*(y-(y0+y1)/2)];};
  const path=points=>{c.beginPath();points.forEach((p,i)=>c[i?'lineTo':'moveTo'](...place(p)));};
  c.lineJoin='round';c.strokeStyle=LINE;c.lineWidth=1.5;
  OTHERS.forEach(([a,b],axis)=>{
    for(let i=0;i<=size[a];i++)for(let j=0;j<=size[b];j++){
      const from=[0,0,0],to=[0,0,0];from[a]=to[a]=i;from[b]=to[b]=j;to[axis]=size[axis];
      path([from,to]);c.stroke();
    }
  });
  const fill=(ids,share,colour)=>{for(const id of ids){path(faceCorners(facePlace(id),share,share));c.closePath();c.fillStyle=colour;c.fill();if(colour===GATE_FILL){c.strokeStyle=GATE;c.lineWidth=3;c.stroke();}}};
  fill(walls,1,WALL);fill(gates,0.7,GATE_FILL);
}
