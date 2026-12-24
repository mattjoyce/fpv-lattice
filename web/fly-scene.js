import * as THREE from './vendor/three.js';
import {AMBER,START_BLUE,gate,label,solids,startGate} from './parts.js';
import {faceCorners,startRing} from './shape.js';

/* The pilot's view of a course. draw(pose, {cam, fov}) draws it from the quad; mark(flown, started) fades what has been flown;
   where(point) says where a point is on the screen, x and y from -1 to 1 while in view, and which way it is, toX and toY. */
const SKY='#9dbccb', GROUND='#66745f', BEAM='#4d626f', WALL='#a77067', DONE=0.2;

/* Speckled ground with a line every cell, so height and speed can be seen. */
function ground(cell){
  const c=document.createElement('canvas');c.width=c.height=512;
  const x=c.getContext('2d');x.fillStyle=GROUND;x.fillRect(0,0,512,512);
  let n=7;const next=()=>(n=n*16807%2147483647)/2147483647;
  for(let i=0;i<1500;i++){x.fillStyle=next()<0.5?'rgba(30,42,30,.22)':'rgba(214,220,190,.16)';const s=2+7*next();x.fillRect(512*next(),512*next(),s,s);}
  x.strokeStyle='rgba(235,240,225,.35)';x.lineWidth=5;x.strokeRect(0,0,512,512);
  const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;map.wrapS=map.wrapT=THREE.RepeatWrapping;map.anisotropy=8;
  const across=400;map.repeat.set(across/cell,across/cell);
  const plane=new THREE.Mesh(new THREE.PlaneGeometry(across,across),new THREE.MeshLambertMaterial({map}));
  plane.rotation.x=-Math.PI/2;
  return plane;
}

export function createFlyScene(host,course){
  const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  host.prepend(renderer.domElement);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(90,1,0.02,500),quad=new THREE.Group();
  scene.background=new THREE.Color(SKY);scene.fog=new THREE.Fog(SKY,60,200);
  const sun=new THREE.DirectionalLight('#fff4e0',2);sun.position.set(0.5,1,0.8);
  scene.add(new THREE.HemisphereLight('#e8f4ff','#7d8570',1.6),sun,quad);quad.add(camera);

  const cell=Math.min(...course.cell??[course.cube]),floor=ground(cell),start=startGate(course),ring=startRing(course);
  floor.position.set(0,0,course.bounds[2]/2);
  scene.add(floor,solids(course.beams,BEAM),start);
  if(course.panels?.length)scene.add(solids(course.panels,WALL));
  const word=label('START',START_BLUE,2.4);word.scale.set(0.7*ring.r,0.29*ring.r,1);word.position.set(ring.x,ring.y+1.25*ring.r,ring.z);start.add(word);
  /* Each gate's number sits on its frame's edge, clear of the way through. */
  const gates=course.targets.map((g,i)=>{
    const object=gate(g),width=g.width??g.size,height=g.height??g.size,s=0.24*Math.min(width,height),number=label(String(i+1),AMBER);
    const [,,c,d]=faceCorners(g,width,height);
    number.scale.set(s,s,1);number.position.set((c[0]+d[0])/2,(c[1]+d[1])/2,(c[2]+d[2])/2);
    object.add(number);scene.add(object);
    object.traverse(o=>{if(o.material){o.material.transparent=true;o.userData.opacity=o.material.opacity;}});
    return object;
  });

  new ResizeObserver(()=>{renderer.setSize(host.clientWidth,host.clientHeight);}).observe(host);
  const size=()=>camera.aspect=Math.max(1,host.clientWidth)/Math.max(1,host.clientHeight);
  return {
    start:ring,
    draw({pos,q},{cam,fov}){
      quad.position.fromArray(pos);quad.quaternion.fromArray(q);
      camera.rotation.x=cam*Math.PI/180;
      // fov is across the screen, as goggles state it; Three.js wants it up the screen.
      camera.fov=Math.min(150,2*Math.atan(Math.tan(fov*Math.PI/360)/size())*180/Math.PI);camera.updateProjectionMatrix();
      renderer.render(scene,camera);
    },
    mark(flown,started){
      start.visible=!started;
      gates.forEach((g,i)=>g.traverse(o=>{if(o.material)o.material.opacity=o.userData.opacity*(flown[i]?DONE:1);}));
    },
    where({x,y,z}){
      const p=new THREE.Vector3(x,y,z).applyMatrix4(camera.matrixWorldInverse);
      // Which way to turn for it, in the shape of the screen; straight behind counts as down.
      let toX=p.x/size(),toY=p.y;const long=Math.hypot(toX,toY);
      if(long>1e-3){toX/=long;toY/=long;}else{toX=0;toY=-1;}
      if(p.z>-0.01)return {x:Infinity,y:Infinity,toX,toY};
      p.applyMatrix4(camera.projectionMatrix);
      return {x:p.x,y:p.y,toX,toY};
    },
  };
}
