import {createViewer} from '/viewer.js';
import {START,designOf,withFace,withSettings} from './design.js';

const $=id=>document.getElementById(id),form=$('form');
// By name, not as form.elements.length, which is how many there are.
const field=Object.fromEntries([...form.querySelectorAll('input[name]')].map(i=>[i.name,i]));
const viewer=createViewer($('view'),{onPick:face=>toggle(face.face,tool)});
let design=null,built=null,tool='',axis='z',plane=0,today='';
const past=[]; // what Undo goes back to
let open=null; // the saved course on show: {slug, name}, or null

function say(text,bad=false){$('status').textContent=text;$('status').classList.toggle('bad',bad);}

async function call(method,url,body){
  const answer=await fetch(url,{method,headers:body&&{'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
  const out=await answer.json().catch(()=>({error:'The builder gave no answer. Is it still running?'}));
  if(!answer.ok)throw Object.assign(new Error(out.error),{exists:out.exists,today:out.today});
  return out;
}
const problem=error=>say(error instanceof TypeError?'The builder did not answer. Is it still running?':error.message,true);

/* Everything that changes the course waits its turn, and starts from what the one before it left. So quick clicks all count, and Save
   writes what the fields said when it was clicked. */
let queue=Promise.resolve(),refused=0;
const turn=act=>{queue=queue.then(act).catch(problem);return queue;};

/* Build the design make(current design) gives and put it up. One that can't be built leaves the last on show, fields and all.
   Undo returns to the design before, and with it to the saved course it belonged to when was is given. */
async function build(make,{undo=true,keep=true,was=null}={}){
  const next=make(design);
  let got;
  try{got=await call('POST','/api/build',next);}
  catch(error){refused++;if(built)fill();throw error;}
  if(undo&&design){past.push({design,was});if(past.length>200)past.shift();}
  built=got;
  // The server fits the gate size and count to the lattice.
  design={...next,gate:got.course.gate,gates:got.course.gates};
  viewer.show(got.course,{keep});
  fill();layers();gates();report();
}
const change=make=>turn(()=>build(make));
const toggle=(face,what)=>change(d=>withFace(d,built.course,face,what));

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

/* The settings with one field's new value. */
function edit(d,name,value){
  const {gate_faces,wall_faces,...out}=d,side=['cw','cl','ch'].indexOf(name);
  if(side>=0)out.cell=d.cell.with(side,value);
  else if(name==='beam'){if(value)out.beam_thickness=+(value/100).toFixed(4);else delete out.beam_thickness;}
  else if(name==='full'){if(value)out.full_face=true;else delete out.full_face;out.gate=value?0:START.gate;}
  else out[name]=value;
  return withSettings(d,out);
}
form.addEventListener('change',e=>{
  const input=e.target,name=input.name;
  if(!field[name]||name==='name')return;
  const value=input.type==='checkbox'?input.checked:input.valueAsNumber;
  // The server fits the gate size and count, so those need only be numbers.
  const fitted=name==='gate'||name==='gates'&&Number.isInteger(value);
  if(fitted?Number.isNaN(value):!input.validity.valid){input.reportValidity();return;}
  change(d=>edit(d,name,value));
});
// Rolling starts hand-placed faces again.
$('roll').onclick=()=>change(({gate_faces,wall_faces,...rest})=>({...rest,seed:1+Math.floor(Math.random()*2147483646)}));
$('undo').onclick=()=>turn(async()=>{
  if(!past.length)return;
  const {design:back,was}=past.pop();
  await build(()=>back,{undo:false});
  if(was){open=was.open;field.name.value=was.name;}
});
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
      button('×',`Remove gate ${i+1}`,()=>toggle(g.face,'gate')),
    );
    li.onpointerenter=()=>viewer.mark(face);li.onpointerleave=()=>viewer.mark(null);
    return li;
  }));
}

form.addEventListener('submit',e=>{
  e.preventDefault();
  const name=field.name.value.trim(),before=refused;
  turn(async()=>{
    if(!built||refused!==before)return; // a change still on its way was refused, and the status says why
    const save=replace=>call('POST','/api/courses',{name,design,replace});
    let got;
    try{got=await save(open?.name===name);}
    catch(error){
      if(!error.exists)throw error;
      if(!confirm(`Replace the saved course "${name}"?`))return;
      got=await save(true);
    }
    open={slug:got.slug,name};
    await list();say(`Saved ${name}.`);
  });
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
  const fly=view.cloneNode();fly.href=`/fly.html?course=${c.slug}`;fly.textContent='Fly';
  tools.append(view,fly);
  if(!c.locked){
    const date=document.createElement('input');
    Object.assign(date,{type:'date',min:today,value:c.date??''});date.setAttribute('aria-label',`Day for ${c.name}`);
    const save=()=>{
      if(date.validity.badInput){date.value=c.date??'';say('That date was not complete, so nothing changed.',true);return;}
      if((c.date??'')===date.value)return;
      const day=date.value,put=now=>call('PUT',`/api/courses/${c.slug}/date`,{date:day,today:now});
      turn(async()=>{
        try{
          try{await put(false);}
          catch(error){
            if(!error.today)throw error;
            if(!confirm(`Put "${c.name}" up for today? It can't be changed after that.`))return;
            await put(true);
          }
          say(day?`${c.name} is on ${day}.`:`${c.name} has no date now.`);
        }finally{await list();}
      });
    };
    date.onblur=save; // typing a date passes through other valid ones, so wait until the field is left
    date.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();date.blur();}};
    tools.append(date,button('Delete',`Delete ${c.name}`,()=>turn(async()=>{
      if(!confirm(`Delete "${c.name}"?`))return;
      await call('DELETE',`/api/courses/${c.slug}`);
      if(open?.slug===c.slug)open=null;
      await list();say(`Deleted ${c.name}.`);
    })));
  }
  li.append(name,about,tools);
  return li;
}
const load=c=>turn(async()=>{
  const course=await call('GET',`/courses/${c.slug}.json`);
  await build(()=>designOf(course),{keep:false,was:{open,name:field.name.value}});
  open={slug:c.slug,name:course.name};field.name.value=course.name;
});

await turn(()=>build(()=>START));
if(built)plane=front(axis);
await turn(list);
