import {dayName,pageFor} from './day.js';
import {drawLayout} from './layout.js';

/* Every day so far, a calendar month at a time, newest first. */
const message=document.getElementById('message'),PICTURE=220; // px
const make=(tag,props={},...inside)=>{const e=Object.assign(document.createElement(tag),props);e.append(...inside);return e;};

function tile(day){
  const picture=make('canvas',{width:PICTURE,height:PICTURE});
  picture.setAttribute('aria-hidden','true');drawLayout(picture,day);
  const link=make('a',{href:pageFor('./',day.date),title:day.name},make('strong',{textContent:+day.date.slice(8)}),picture,make('span',{textContent:day.name}));
  link.setAttribute('aria-label',`${dayName(day.date)}: ${day.name}`);
  return make('li',{},link);
}
function month(days){
  const first=new Date(`${days[0].date.slice(0,7)}-01T00:00Z`),lead=(first.getUTCDay()+6)%7; // weeks start on Monday
  const list=make('ol',{className:'month'},...['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>make('li',{className:'weekday',textContent:d})));
  for(const day of [...days].reverse()){
    const li=tile(day),n=lead+ +day.date.slice(8)-1;
    li.style.gridColumn=n%7+1;li.style.gridRow=Math.floor(n/7)+2;
    list.append(li);
  }
  return [make('h2',{textContent:first.toLocaleDateString('en-GB',{timeZone:'UTC',month:'long',year:'numeric'})}),list];
}
async function load(){
  const answer=await fetch('api/days');
  if(!answer.ok)throw new Error(`days: ${answer.status}`);
  const {days}=await answer.json();
  if(!days.length){message.textContent='No courses yet.';return;}
  const months=new Map();
  for(const d of days){const m=d.date.slice(0,7);months.set(m,[...months.get(m)??[],d]);}
  document.getElementById('months').append(...[...months.values()].flatMap(month));
  message.remove();
}
load().catch(error=>{console.error(error);message.textContent='The past days could not be loaded. Try loading the page again.';});
