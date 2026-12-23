/* A design is what the server builds: the settings and, once adjusted by hand, the faces its gates and walls are on. */

/* The settings that place gates and walls. Changing one starts them again; the others keep faces placed by hand. */
const PLACING=['width','length','height','gates','walls','seed'];

export const START={width:4,length:4,height:3,cell:[5,5,5],gate:2.5,gates:10,seed:1,struts:90,walls:8};

/* The design after the settings change, keeping hand-placed faces unless a setting that places them changed. */
export function withSettings(design,settings){
  const next={...settings};
  if(design.gate_faces&&PLACING.every(k=>(design[k]??0)===(settings[k]??0))&&!design.full_face===!settings.full_face){
    next.gate_faces=design.gate_faces;next.wall_faces=design.wall_faces;
  }
  return next;
}

/* The design after a click on a face with the gate or wall tool: put one there, or take away the one that is. */
export function withFace(design,course,face,tool){
  const gates=course.targets.map(g=>g.face),walls=course.wall_faces??[];
  const less=list=>list.filter(f=>f!==face);
  const had=(tool==='gate'?gates:walls).includes(face);
  const next={...design,gate_faces:less(gates),wall_faces:less(walls)};
  if(!had)next[tool+'_faces'].push(face);
  next.gates=next.gate_faces.length;
  return next;
}

/* The design a saved course was made from. A course keeps equal sides as size. */
export function designOf(course){
  const {size,gate,seed,struts,beam_thickness,full_face}=course;
  const design={width:course.width??size,length:course.length??size,height:course.height??size,
    cell:course.cell??[course.cube,course.cube,course.cube],gate,gates:course.targets.length,seed,struts,walls:course.walls??0};
  if(beam_thickness)design.beam_thickness=beam_thickness;
  if(full_face)design.full_face=true;
  if(course.edited){design.gate_faces=course.targets.map(g=>g.face);design.wall_faces=course.wall_faces??[];}
  return design;
}
