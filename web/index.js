import {createViewer} from './viewer.js';

const $=id=>document.getElementById(id);
const say=text=>{$('message').textContent=text;};

/* ?course=<name> shows that course file; without one, the sample. */
async function load(){
  const name=new URLSearchParams(location.search).get('course')??'sample';
  if(!/^[a-z0-9-]+$/.test(name))return say('There is no course with that name.');
  const answer=await fetch(`courses/${name}.json`);
  if(!answer.ok)return say('There is no course with that name.');
  const course=await answer.json();
  const viewer=createViewer($('view'));
  viewer.show(course);
  $('fly').href=`fly.html?course=${name}`;
  $('reset').onclick=()=>viewer.reset();
  $('name').textContent=document.title=course.name;
  $('about').textContent=`${course.targets.length} gates. Drag to turn, scroll or pinch to zoom.`;
  say('');
}
load().catch(error=>{console.error(error);say('The course could not be shown. Try loading the page again.');});
