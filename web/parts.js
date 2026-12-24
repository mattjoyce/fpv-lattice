import * as THREE from './vendor/three.js';
import {faceCorners,ringPositions,startRing} from './shape.js';

/* The parts of a course as Three.js objects, for the viewer and the fly page. */
export const AMBER='#ffb547', START_BLUE='#3d9bff';

export function label(text,colour,wide=1){
  const c=document.createElement('canvas');c.width=64*wide;c.height=64;
  const x=c.getContext('2d');
  x.fillStyle='rgba(16,26,32,.82)';x.beginPath();x.roundRect(2,2,c.width-4,60,30);x.fill();
  x.fillStyle=colour;x.font='bold 38px system-ui, sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText(text,c.width/2,34);
  const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map}));
  s.userData.wide=wide;
  return s;
}

export function solids(boxes,colour){
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshLambertMaterial({color:colour}),boxes.length);
  const m=new THREE.Matrix4();
  boxes.forEach(([x,z,hx,hz,,,y0,y1],i)=>mesh.setMatrixAt(i,m.makeScale(2*hx,y1-y0,2*hz).setPosition(x,(y0+y1)/2,z)));
  return mesh;
}

export const positions=list=>new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(list,3));
export const sheer=(color,opacity)=>new THREE.MeshBasicMaterial({color,opacity,transparent:true,side:THREE.DoubleSide,depthWrite:false});

export function pane(corners,colour,opacity){
  const geometry=positions(corners.flat());geometry.setIndex([0,1,2,0,2,3]);
  return new THREE.Mesh(geometry,sheer(colour,opacity));
}
export const outline=(corners,colour)=>new THREE.LineLoop(positions(corners.flat()),new THREE.LineBasicMaterial({color:colour}));

export function gate(g){
  const width=g.width??g.size,height=g.height??g.size,out=new THREE.Group();
  const corners=faceCorners(g,width,height),band=Math.min(0.15,Math.max(0.015,0.05*Math.min(width,height)));
  const ring=new THREE.Mesh(positions(ringPositions(corners,faceCorners(g,width-2*band,height-2*band))),sheer(AMBER,1));
  out.add(pane(corners,AMBER,0.1),ring,outline(corners,AMBER));
  return out;
}

export function startGate(course){
  const {x,y,z,r,h}=startRing(course);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(r,0.05*r,8,48),new THREE.MeshBasicMaterial({color:START_BLUE}));
  ring.position.set(x,y,z);ring.rotation.y=-h;
  return new THREE.Group().add(ring);
}

export function empty(group){
  group.traverse(o=>{if(o!==group){o.geometry?.dispose();o.material?.map?.dispose();o.material?.dispose();o.dispose?.();}});
  group.clear();
}
