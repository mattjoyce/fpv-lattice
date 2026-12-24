import {expect,test} from 'bun:test';
import {facePlace} from '../web/layout.js';
import {cameraDistance,coursePoints,faceCorners,startRing} from '../web/shape.js';
import {START,designOf,withFace,withSettings} from '../builder/design.js';

test('a face lies in its own plane with its width and height the right way round',()=>{
  const face={x:1,y:2,z:3};
  const span=axis=>[0,1,2].map(k=>{const v=faceCorners({...face,axis},4,6).map(p=>p[k]);return Math.max(...v)-Math.min(...v);});
  expect(span('x')).toEqual([0,6,4]);
  expect(span('y')).toEqual([4,0,6]);
  expect(span('z')).toEqual([4,6,0]);
});

test('the first view holds the whole course, wide or tall',()=>{
  const course={start:{x:0,z:0,h:0},cell:[5,5,5],bounds:[-10,0,-40,10,20,-20]};
  const target=[0,10,-30],out=[0.62,0.42,1].map(v=>v/Math.hypot(0.62,0.42,1));
  for(const aspect of [2.4,0.5]){
    const far=cameraDistance(coursePoints(course),target,out,45,aspect),eye=target.map((v,i)=>v+out[i]*far);
    const flat=Math.hypot(out[0],out[2]),right=[out[2]/flat,0,-out[0]/flat];
    let edge=0;
    for(const p of coursePoints(course)){
      const d=p.map((v,i)=>v-eye[i]),dot=a=>d[0]*a[0]+d[1]*a[1]+d[2]*a[2],deep=-dot(out);
      const side=dot(right),rise=Math.sqrt(Math.max(0,dot(d)-deep*deep-side*side)),t=Math.tan(Math.PI/8);
      edge=Math.max(edge,Math.abs(side)/deep/t/aspect,rise/deep/t);
    }
    expect(edge).toBeCloseTo(1,6); // the furthest point just touches the edge
  }
  expect(startRing({...course,cell:[1,2,2]}).r).toBeCloseTo(0.625);
});

const course={...START,width:undefined,length:undefined,height:undefined,size:3,edited:true,
  targets:['a','b','c','d'].map(face=>({face})),wall_faces:['w']};

test('clicking a face adds, removes or swaps what is on it',()=>{
  const d=designOf(course);
  expect([d.width,d.gates,d.gate_faces]).toEqual([3,4,['a','b','c','d']]);
  expect(withFace(d,course,'e','gate').gate_faces).toEqual(['a','b','c','d','e']);
  expect(withFace(d,course,'b','gate')).toMatchObject({gates:3,gate_faces:['a','c','d'],wall_faces:['w']});
  expect(withFace(d,course,'w','gate')).toMatchObject({gates:5,gate_faces:['a','b','c','d','w'],wall_faces:[]});
  expect(withFace(d,course,'a','wall')).toMatchObject({gates:3,wall_faces:['w','a']});
});

test('hand-placed faces outlast changes of size but not of seed',()=>{
  const d=designOf(course),{gate_faces,wall_faces,...settings}=d;
  expect(withSettings(d,{...settings,cell:[6,6,6],gate:3,struts:70}).gate_faces).toEqual(gate_faces);
  for(const k of ['width','length','height','gates','walls','seed'])expect(withSettings(d,{...settings,[k]:settings[k]+1}).gate_faces).toBeUndefined();
  expect(withSettings(d,{...settings,full_face:true}).gate_faces).toBeUndefined();
});

test('a face name gives the place the lattice put it',async()=>{
  const c=await Bun.file('web/courses/sample.json').json(),[x0,,z0]=c.bounds,[w,l,h]=c.cell;
  for(const g of c.targets){
    const f=facePlace(g.face);
    expect([f.axis,x0+f.x*w,c.lift+f.y*h,z0+f.z*l]).toEqual([g.axis,g.x,g.y,g.z]);
  }
});
