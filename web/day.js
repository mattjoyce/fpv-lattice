/* What the pages share about a day's course: its file, its nine levels, and the best times kept in this browser. */
import {PENALTY} from './rules.js';

export const CELLS=[6,4,2], OPENINGS=[100,75,50]; // m and % of the face, each easiest first, as internal/lattice has them
export const levelId=(cell,opening)=>`${cell}m-${opening}`;
export const levelName=id=>id.replace(/^(\d+)m-(\d+)$/,'$1 m cells, $2% gates');

export const secs=t=>t<60?t.toFixed(2):`${Math.floor(t/60)}:${(t%60).toFixed(2).padStart(5,'0')}`;
/* A page about one course, at one of its levels when given. */
export const pageFor=(page,course,level)=>`${page}?course=${course}${level?`&level=${level}`:''}`;

/* The course file called name, or null when there is none. */
export async function courseFile(name){
  if(!/^[a-z0-9-]+$/.test(name))return null;
  const answer=await fetch(`courses/${name}.json`);
  if(answer.status===404)return null;
  if(!answer.ok)throw new Error(`${name}: ${answer.status}`);
  return answer.json();
}
/* One level of a course file, or the course as it was drawn when no level is asked for; null for a level it hasn't got. */
export function courseAt(file,level){
  if(!level)return file;
  const built=file.levels?.find(l=>l.id===level);
  return built?{...built,name:file.name}:null;
}

export const store={
  get(key){try{return JSON.parse(localStorage.getItem(key));}catch{return null;}},
  set(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{/* private browsing: it lasts until the page closes */}},
};
/* A best belongs to the course as built and the rules it was flown by, so changing either starts it again. */
const keys=new WeakMap();
function courseKey(course){
  if(!keys.has(course)){
    let h=2166136261;
    for(const b of new TextEncoder().encode(JSON.stringify([PENALTY,course.beams,course.panels,course.targets,course.start])))h=Math.imul(h^b,16777619)>>>0;
    keys.set(course,h.toString(36));
  }
  return keys.get(course);
}
/* kind is what flew it: 'radio' or 'keyboard'. A best is {time, splits}. */
export const bestOf=(course,kind)=>store.get(`best:${courseKey(course)}:${kind}`);
export const keepBest=(course,kind,best)=>store.set(`best:${courseKey(course)}:${kind}`,best);

/* "Friday 25 December 2026" for 2026-12-25. */
export const dayName=date=>new Date(`${date}T00:00Z`).toLocaleDateString('en-GB',{timeZone:'UTC',weekday:'long',day:'numeric',month:'long',year:'numeric'});
