/* The score tables: getting them, sending a run, and showing one. An entry is {id, name, time, crashes, input, at, on_day}. */
import {secs} from './day.js';

export const TOP=100;

/* A day's tables by level, or null where there are none to be had, as in the builder. */
export async function dayScores(day){
  if(!/^\d{4}-\d\d-\d\d$/.test(day))return null;
  const answer=await fetch(`api/scores/${day}`);
  if(answer.status===404)return null;
  if(!answer.ok)throw new Error(`scores: ${answer.status}`);
  return answer.json();
}
/* Send a finished run. Gives {rank, table}; rank 0 is off the end. */
export async function sendRun(day,level,run){
  const answer=await fetch(`api/scores/${day}/${level}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(run)});
  if(answer.ok)return answer.json(); // cut short, it throws, and the run can be sent again
  const {error}=await answer.json().catch(()=>({}));
  throw Object.assign(new Error(error??'the site had a problem'),{refused:true});
}
/* The place a time would take: after any equal to it. */
export const placeOf=(table,time)=>table.filter(e=>e.time<=time).length+1;

const make=(tag,props={},...inside)=>{const e=Object.assign(document.createElement(tag),props);e.append(...inside);return e;};
function mark(text,meaning){
  const s=make('span',{textContent:text,title:meaning});
  s.setAttribute('role','img');s.setAttribute('aria-label',meaning);
  return s;
}
/* Fill a table element with entries, marking the one with id mine. */
export function showTable(table,entries,mine){
  table.replaceChildren(...entries.map((e,i)=>{
    const crashes=e.crashes?`, ${e.crashes} crash${e.crashes>1?'es':''}`:'';
    const row=make('tr',{title:`${new Date(e.at).toLocaleString()}${crashes}`},
      make('td',{textContent:i+1}),make('td',{textContent:e.name}),
      make('td',{},e.input==='keyboard'?mark('⌨️','keyboard'):mark('🎮','radio or controller')),
      make('td',{},e.on_day?mark('★','flown on the day'):''),make('td',{textContent:secs(e.time)}));
    if(e.id===mine)row.className='mine';
    return row;
  }));
}
