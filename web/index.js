import {bestOf,courseAt,courseFile,dayName,levelName,pageFor,secs,store} from './day.js';
import {dayScores,showTable} from './scores.js';
import {createViewer} from './viewer.js';

/* The front page: a day's course with its nine levels. ?course=<day> shows that day, and without one the newest; &level= picks one. */
const $=id=>document.getElementById(id);
const say=text=>{$('message').textContent=text;};
const asked=new URLSearchParams(location.search);

/* The days so far. The builder has none, and shows its courses by name. */
async function daysSoFar(){
  const answer=await fetch('api/days');
  return answer.ok?answer.json():{days:[]};
}
const bestAt=course=>Math.min(...['radio','keyboard'].map(kind=>bestOf(course,kind)?.time??Infinity));

/* The levels, each with its leader and your own best. They are the file's own, as an old day may have other sizes than a new one. */
function levelTable(file,scores,pick){
  const [cells,openings]=[0,1].map(part=>[...new Set(file.levels.map(l=>l.id.split('m-')[part]))]);
  const head=document.createElement('tr');head.append(document.createElement('th'));
  head.append(...openings.map(o=>Object.assign(document.createElement('th'),{textContent:`${o}% gate`,scope:'col'})));
  $('levels').replaceChildren(head,...cells.map((cell,i)=>{
    const tr=document.createElement('tr');
    tr.append(Object.assign(document.createElement('th'),{textContent:`${cell} m`,scope:'row'}));
    openings.forEach((opening,j)=>{
      const id=`${cell}m-${opening}`,best=bestAt(courseAt(file,id)),top=scores?.[id]?.[0],b=document.createElement('button');
      const small=text=>Object.assign(document.createElement('small'),{textContent:text});
      b.append(top?secs(top.time):'–',small(top?.name??''),small(best<Infinity?`you ${secs(best)}`:''));
      b.dataset.level=id;b.dataset.hard=i+j;b.onclick=()=>pick(id);
      b.setAttribute('aria-label',levelName(id)+(top?`, ${top.name} leads with ${secs(top.time)}`:', nobody has flown it yet')+(best<Infinity?`, your best ${secs(best)}`:''));
      tr.insertCell().append(b);
    });
    return tr;
  }));
}

/* When the next day begins, in the visitor's own time. */
function nextDay(){
  const now=new Date(),at=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1));
  return at.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
}

async function load(){
  const {today,days}=await daysSoFar(),name=asked.get('course')??days[0]?.date??'sample',file=await courseFile(name);
  if(!file)return say('There is no course with that name.');
  const scores=await dayScores(name).catch(error=>{console.error(error);return null;}); // the course can be flown without them
  const viewer=createViewer($('view')),isDay=days.some(d=>d.date===name);
  $('reset').onclick=()=>viewer.reset();
  $('history').hidden=!days.length;$('today').hidden=!days.length||name===days[0].date;
  $('date').textContent=isDay?dayName(name)+(name===today?', today':''):'';
  $('name').textContent=file.name;document.title=`${file.name} · fpv-lattice`;
  $('next').textContent=name===today?`The next course opens at ${nextDay()}, your time.`:'';

  function show(level){
    const course=courseAt(file,level),{bounds:b,targets:t}=course,g=t[0],m=v=>+v.toFixed(2);
    viewer.show(course,{keep:true});
    $('about').textContent=`${t.length} gates about ${m(Math.min(g.width??g.size,g.height??g.size))} m wide, in a lattice ${m(b[3]-b[0])} × ${m(b[5]-b[2])} m and ${m(b[4])} m tall. The drone is 0.1 m across.`;
    $('fly').href=pageFor('fly.html',name,level);
    const table=scores?.[level]??[];
    $('top').hidden=!scores;$('key').hidden=!table.some(e=>e.on_day);
    $('none').textContent=table.length?'':'Nobody yet. Be the first.';showTable($('scores'),table);
    for(const x of $('levels').querySelectorAll('button'))x.setAttribute('aria-pressed',String(x.dataset.level===level));
  }
  $('panel').hidden=false;
  if(!file.levels){$('pick').hidden=true;show(null);say('');return;}
  const pick=level=>{
    show(level);store.set('level',level);
    history.replaceState(null,'',pageFor('./',name,level)); // so a reload, a link or Back from flying comes to this level
  };
  levelTable(file,scores,pick);
  const first=[asked.get('level'),store.get('level'),file.levels[0].id].find(id=>id&&courseAt(file,id));
  show(first);say('');
}
load().catch(error=>{console.error(error);say('The course could not be shown. Try loading the page again.');});
// Back from flying: the browser may bring this page back as it was, without the new best.
addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
