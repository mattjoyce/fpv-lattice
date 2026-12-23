import * as THREE from './vendor/three.js';
import {cameraDistance,coursePoints,faceCorners,ringPositions,startRing} from './shape.js';

/* Shows one course: beams, wall panels, numbered gates and START. Drag to turn, scroll or pinch to zoom, right-drag or two fingers to
   move. It draws only when something changes, so a page left open costs nothing.

   show(course, {keep}) draws a course; keep leaves the camera where it is unless the lattice changed size.
   layer(faces) marks faces that can be clicked (onPick gets the face); layer(null) puts them away.
   mark(face) outlines one face, null none. reset() goes back to the first view. */
const COLOUR={back:'#101a20',grid:'#2b404b',beam:'#9aa6ad',wall:'#a77067',gate:'#ffb547',start:'#3d9bff',layer:'#8cc4ff',mark:'#ffffff'};
const FOV=45, LABEL=24, CLICK=5; // degrees, px high, px a click may wander
const FIRST_VIEW=new THREE.Vector3(0.62,0.42,1).normalize(); // from in front of the lattice, to its right and above

function label(text,colour,wide=1){
  const c=document.createElement('canvas');c.width=64*wide;c.height=64;
  const x=c.getContext('2d');
  x.fillStyle='rgba(16,26,32,.82)';x.beginPath();x.roundRect(2,2,c.width-4,60,30);x.fill();
  x.fillStyle=colour;x.font='bold 38px system-ui, sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText(text,c.width/2,34);
  const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map,depthTest:false,sizeAttenuation:false}));
  s.userData.wide=wide;s.renderOrder=5;
  return s;
}

function solids(boxes,colour){
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshLambertMaterial({color:colour}),boxes.length);
  const m=new THREE.Matrix4();
  boxes.forEach(([x,z,hx,hz,,,y0,y1],i)=>mesh.setMatrixAt(i,m.makeScale(2*hx,y1-y0,2*hz).setPosition(x,(y0+y1)/2,z)));
  return mesh;
}

const positions=list=>new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(list,3));
const sheer=(color,opacity)=>new THREE.MeshBasicMaterial({color,opacity,transparent:true,side:THREE.DoubleSide,depthWrite:false});

function pane(corners,colour,opacity){
  const geometry=positions(corners.flat());geometry.setIndex([0,1,2,0,2,3]);
  return new THREE.Mesh(geometry,sheer(colour,opacity));
}
const outline=(corners,colour)=>new THREE.LineLoop(positions(corners.flat()),new THREE.LineBasicMaterial({color:colour}));

function gate(g,i){
  const width=g.width??g.size,height=g.height??g.size,out=new THREE.Group();
  const corners=faceCorners(g,width,height),band=Math.min(0.15,Math.max(0.015,0.05*Math.min(width,height)));
  const ring=new THREE.Mesh(positions(ringPositions(corners,faceCorners(g,width-2*band,height-2*band))),sheer(COLOUR.gate,1));
  const number=label(String(i+1),COLOUR.gate);number.position.set(g.x,g.y,g.z);
  out.add(pane(corners,COLOUR.gate,0.1),ring,outline(corners,COLOUR.gate),number);
  return out;
}

function startGate(course){
  const {x,y,z,r,h}=startRing(course),out=new THREE.Group();
  const ring=new THREE.Mesh(new THREE.TorusGeometry(r,0.05*r,8,48),new THREE.MeshBasicMaterial({color:COLOUR.start}));
  ring.position.set(x,y,z);ring.rotation.y=-h;
  const word=label('START',COLOUR.start,2.4);word.position.set(x,y,z);
  out.add(ring,word);
  return out;
}

function ground(course){
  const [x0,,z0,x1,,z1]=course.bounds,reach=2*Math.max(x1-x0,-z0),step=[0.5,1,2,5,10,20].find(s=>reach/s<=24)??50;
  const cells=2*Math.ceil(reach/step/2)+2,grid=new THREE.GridHelper(cells*step,cells,COLOUR.grid,COLOUR.grid);
  grid.position.set((x0+x1)/2,0,z0/2);
  return grid;
}

function empty(group){
  group.traverse(o=>{if(o!==group){o.geometry?.dispose();o.material?.map?.dispose();o.material?.dispose();o.dispose?.();}});
  group.clear();
}

export function createViewer(host,{onPick}={}){
  const renderer=new THREE.WebGLRenderer({antialias:true}),canvas=renderer.domElement;
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  canvas.setAttribute('role','img');canvas.setAttribute('aria-label','The course in 3D');
  host.prepend(canvas);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(FOV,1,0.1,1000);
  scene.background=new THREE.Color(COLOUR.back);
  const sun=new THREE.DirectionalLight('#ffffff',2.2);sun.position.set(0.5,1,0.8);
  const shown=new THREE.Group(),layerOf=new THREE.Group(),marked=new THREE.Group();
  scene.add(new THREE.AmbientLight('#ffffff',1.1),sun,shown,layerOf,marked);
  const controls=new THREE.OrbitControls(camera,canvas);
  controls.enableDamping=true;controls.dampingFactor=0.12;
  let course=null,frame=0,hovered=null,home=true; // home: nobody has moved the camera since reset

  function draw(){
    frame=0;
    controls.update(); // while a turn is still slowing down this fires change, which asks for the next frame
    renderer.render(scene,camera);
  }
  const ask=()=>{frame||=requestAnimationFrame(draw);};
  controls.addEventListener('change',ask);
  controls.addEventListener('start',()=>{home=false;});

  function sizeLabels(){
    const s=2*Math.tan(FOV*Math.PI/360)*LABEL/Math.max(1,host.clientHeight);
    shown.traverse(o=>{if(o.isSprite)o.scale.set(s*o.userData.wide,s,1);});
  }
  function resize(){
    const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);
    renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();
    sizeLabels();
    if(home)reset();
    draw(); // at once: setSize has just cleared the canvas
  }
  function reset(){
    if(!course)return;
    const [x0,,z0,x1,y1,z1]=course.bounds,
      target=[(x0+x1)/2,0.4*y1,0.6*(z0+z1)/2+0.4*z0/2]; // turn about a point in the lattice, a little towards START so both fill the view
    const far=1.08*cameraDistance(coursePoints(course),target,FIRST_VIEW.toArray(),FOV,camera.aspect);
    controls.target.fromArray(target);
    camera.position.copy(controls.target).addScaledVector(FIRST_VIEW,far);
    camera.near=far/500;camera.far=far*12;camera.updateProjectionMatrix();
    controls.minDistance=far/50;controls.maxDistance=far*4;
    controls.update();home=true;ask();
  }
  function show(next,{keep=false}={}){
    const same=course&&String(course.bounds)===String(next.bounds);
    course=next;empty(shown);
    shown.add(ground(course),solids(course.beams,COLOUR.beam),startGate(course),...course.targets.map(gate));
    if(course.panels?.length)shown.add(solids(course.panels,COLOUR.wall));
    sizeLabels();
    if(!same||!keep)reset();
    ask();
  }
  function mark(face){
    empty(marked);
    if(face){
      const corners=faceCorners(face,face.width,face.height);
      marked.add(pane(corners,COLOUR.mark,0.22),outline(corners,COLOUR.mark));
    }
    ask();
  }
  function layer(faces){
    empty(layerOf);hovered=null;mark(null);
    canvas.style.cursor='';
    for(const face of faces??[]){
      const corners=faceCorners(face,0.94*face.width,0.94*face.height),p=pane(corners,COLOUR.layer,0.13);
      p.userData.face=face;p.add(outline(corners,COLOUR.layer));layerOf.add(p);
    }
  }

  const ray=new THREE.Raycaster(),at=new THREE.Vector2();
  function faceUnder(e){
    if(!layerOf.children.length)return null;
    const box=canvas.getBoundingClientRect();
    ray.setFromCamera(at.set((e.clientX-box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2),camera);
    return ray.intersectObjects(layerOf.children,false)[0]?.object.userData.face??null;
  }
  function hover(face){
    if(face===hovered)return;
    hovered=face;canvas.style.cursor=face?'pointer':'';mark(face);
  }
  let down=null,fingers=0;
  canvas.addEventListener('pointerdown',e=>{fingers++;down=fingers===1&&e.button===0?{x:e.clientX,y:e.clientY}:null;});
  canvas.addEventListener('pointermove',e=>{
    if(down&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>CLICK)down=null;
    if(!e.buttons)hover(faceUnder(e));
  });
  canvas.addEventListener('pointerup',e=>{
    fingers=Math.max(0,fingers-1);
    const face=down&&faceUnder(e);down=null;
    if(face)onPick?.(face);
  });
  canvas.addEventListener('pointercancel',()=>{fingers=Math.max(0,fingers-1);down=null;});
  canvas.addEventListener('pointerleave',()=>hover(null));

  new ResizeObserver(resize).observe(host);
  resize();
  return {show,layer,mark,reset};
}
