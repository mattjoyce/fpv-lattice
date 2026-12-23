import {createViewer} from '/viewer.js';
import {START,designOf,withFace,withSettings} from './design.js';

const $=id=>document.getElementById(id),form=$('form');
// By name, not as form.elements.length, which is how many there are.
const field=Object.fromEntries([...form.querySelectorAll('input[name]')].map(i=>[i.name,i]));
const viewer=createViewer($('view'),{onPick:face=>change(withFace(design,built.course,face.face,tool))});
let design=null,built=null,tool='',axis='z',plane=0,asked=0,today='';
const past=[]; // designs to undo to
let open=null; // the saved course on show: {slug, name}, or null

function say(text,bad=false){$('status').textContent=text;$('status').classList.toggle('bad',bad);}

async function call(method,url,body){
  const answer=await fetch(url,{method,headers:body&&{'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
  const out=await answer.json().catch(()=>({error:'The builder gave no answer. Is it still running?'}));
  if(!answer.ok)throw Object.assign(new Error(out.error),{exists:out.exists});
  return out;
}
const problem=error=>say(error instanceof TypeError?'The builder did not answer. Is it still running?':error.message,true);

/* Build a design and put it up. Only the latest one asked for is shown; one that can't be built leaves the last on show. */
async function change(next,{undo=true,keep=true}={}){
  const mine=++asked;
  try{
    const got=await call('POST','/api/build',next);
    if(mine!==asked)return;
    if(undo&&design){past.push(design);if(past.length>200)past.shift();}
    built=got;
    // The server fits the gate size and count to the lattice.
    design={...next,gate:got.course.gate,gates:got.course.gates};
    viewer.show(got.course,{keep});
    fill();layers();gates();report();
  }catch(error){if(mine===asked)problem(error);}
}

function report(){
  const c=built.course,b=c.bounds,m=v=>+v.toFixed(2);
  const inside=c.targets.filter(g=>!g.outer).length;
  say(`${c.targets.length} gates (${inside} inside), ${c.panels?.length??0} walls. ${m(b[3]-b[0])} × ${m(b[5]-b[2])} m, top at ${m(b[4])} m.`);
}

function fill(){
  const l=built.limits;
  for(const k of ['width','length','height','gates','gate','walls','struts','seed'])field[k].value=design[k];
  [field.cw.value,field.cl.value,field.ch.value]=design.cell;
  field.beam.value=design.beam_thickness?+(100*design.beam_thickness).toFixed(2):'';
  field.full.checked=!!design.full_face;
  field.gate.disabled=!!design.full_face;if(design.full_face)field.gate.value='';
  Object.assign(field.gate,{min:l.gate_min,max:l.gate_max,step:l.gate_step});
  field.gates.max=l.gates;
  $('edited').hidden=!design.gate_faces;
  $('undo').disabled=!past.length;
}

function settings(){
  const n=k=>field[k].valueAsNumber;
  const out={width:n('width'),length:n('length'),height:n('height'),cell:[n('cw'),n('cl'),n('ch')],
    gates:n('gates'),gate:field.full.checked?0:n('gate')||design.gate||START.gate,walls:n('walls'),struts:n('struts'),seed:n('seed')};
  if(field.beam.value)out.beam_thickness=+(n('beam')/100).toFixed(4);
  if(field.full.checked)out.full_face=true;
  return out;
}

/* The gate size and count are fitted by the server, so only the other fields must be right before asking. */
form.addEventListener('change',e=>{
  if(!e.target.name||e.target.name==='name')return;
  const wrong=Object.values(field).find(i=>!['gate','gates','name'].includes(i.name)&&!i.validity.valid);
  if(wrong){wrong.reportValidity();return;}
  if(!Number.isInteger(field.gates.valueAsNumber))field.gates.value=design.gates;
  change(withSettings(design,settings()));
});
$('roll').onclick=()=>{
  const {gate_faces,wall_faces,...rest}=design; // rolling starts hand-placed faces again
  change({...rest,seed:1+Math.floor(Math.random()*2147483646)});
};
$('undo').onclick=()=>{if(past.length)change(past.pop(),{undo:false});};
$('reset').onclick=()=>viewer.reset();

/* Adjusting by hand works on one layer of faces at a time, so a click can only mean one face. */
const dimensions=()=>({x:design.width,y:design.height,z:design.length});
function layers(){
  const last=dimensions()[axis];
  plane=Math.min(plane,last);
  $('layers').hidden=!tool;
  // Layers along z are counted from the front, where the pilot comes in.
  $('plane').textContent=`${(axis==='z'?last-plane:plane)+1} of ${last+1}`;
  $('less').disabled=axis==='z'?plane===last:plane===0;
  $('more').disabled=axis==='z'?plane===0:plane===last;
  $('how').textContent=`Click a face to add or remove a ${tool}.`;
  viewer.layer(tool?built.faces.filter(f=>f.axis===axis&&f.plane===plane):null);
}
function pickTool(next){
  tool=next;
  for(const b of document.querySelectorAll('[data-tool]'))b.setAttribute('aria-pressed',String(b.dataset.tool===tool));
  layers();
}
for(const b of document.querySelectorAll('[data-tool]'))b.onclick=()=>{if(built)pickTool(b.dataset.tool);};
const goLayer=(a,p)=>{axis=$('axis').value=a;plane=p;layers();};
const front=a=>a==='z'?dimensions().z:0;
$('axis').onchange=e=>goLayer(e.target.value,front(e.target.value));
$('less').onclick=()=>goLayer(axis,plane+(axis==='z'?1:-1));
$('more').onclick=()=>goLayer(axis,plane+(axis==='z'?-1:1));

function button(text,label,onclick){
  const b=document.createElement('button');
  Object.assign(b,{type:'button',textContent:text,onclick});b.setAttribute('aria-label',label);
  return b;
}
/* The gates by number: hover to see one, click to go to its layer, × to take it away. */
function gates(){
  $('gates').replaceChildren(...built.course.targets.map((g,i)=>{
    const face=built.faces.find(f=>f.face===g.face),li=document.createElement('li');
    li.append(
      button(String(i+1),`Gate ${i+1}, ${g.where}: go to its layer`,()=>{pickTool('gate');goLayer(face.axis,face.plane);viewer.mark(face);}),
      button('×',`Remove gate ${i+1}`,()=>change(withFace(design,built.course,g.face,'gate'))),
    );
    li.onpointerenter=()=>viewer.mark(face);li.onpointerleave=()=>viewer.mark(null);
    return li;
  }));
}

form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(!built)return;
  const name=field.name.value.trim(),body={name,design,edited:!!design.gate_faces};
  try{
    let got;
    try{got=await call('POST','/api/courses',{...body,replace:open?.name===name});}
    catch(error){
      if(!error.exists)throw error;
      if(!confirm(`Replace the saved course "${name}"?`))return;
      got=await call('POST','/api/courses',{...body,replace:true});
    }
    open={slug:got.slug,name};
    await list();say(`Saved ${name}.`);
  }catch(error){problem(error);}
});

async function list(){
  const got=await call('GET','/api/courses');
  today=got.today;
  $('saved').replaceChildren(...got.courses.map(row));
  if(!got.courses.length)$('saved').textContent='None yet.';
}
function row(c){
  const li=document.createElement('li'),name=document.createElement('strong'),about=document.createElement('small');
  name.textContent=c.name;about.textContent=` ${c.gates} gates${c.locked?`, flown ${c.date}`:''}`;
  const tools=document.createElement('div');tools.className='row';
  tools.append(button('Open',`Open ${c.name}`,()=>load(c)));
  const view=document.createElement('a');view.href=`/?course=${c.slug}`;view.target='_blank';view.textContent='View';
  tools.append(view);
  if(!c.locked){
    const date=document.createElement('input');
    Object.assign(date,{type:'date',min:today,value:c.date??''});date.setAttribute('aria-label',`Day for ${c.name}`);
    const save=async()=>{
      if((c.date??'')===date.value)return;
      if(date.value&&date.value<=today&&!confirm(`Put "${c.name}" up for today? It can't be changed after that.`)){date.value=c.date??'';return;}
      try{await call('PUT',`/api/courses/${c.slug}/date`,{date:date.value});say(date.value?`${c.name} is on ${date.value}.`:`${c.name} has no date now.`);}
      catch(error){problem(error);}
      await list().catch(problem);
    };
    date.onblur=save; // typing a date passes through other valid ones, so wait until the field is left
    date.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();date.blur();}};
    tools.append(date,button('Delete',`Delete ${c.name}`,async()=>{
      if(!confirm(`Delete "${c.name}"?`))return;
      try{await call('DELETE',`/api/courses/${c.slug}`);if(open?.slug===c.slug)open=null;await list();say(`Deleted ${c.name}.`);}
      catch(error){problem(error);}
    }));
  }
  li.append(name,about,tools);
  return li;
}
async function load(c){
  try{
    const course=await call('GET',`/courses/${c.slug}.json`);
    await change(designOf(course),{keep:false});
    open=c;field.name.value=course.name;
  }catch(error){problem(error);}
}

await change(START,{undo:false});
if(built)plane=front(axis);
await list().catch(problem);
