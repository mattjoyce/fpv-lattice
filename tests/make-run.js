/* Flies a course file's level with the test pilot, crashing twice, and prints the run as the page sends it. The Go check is tested
   on what this gives: bun tests/make-run.js > internal/scores/testdata/run.json */
import {createGame,AIR75_RATES} from '../flight/index.ts';
import {carried,routeFor} from './pilot.js';

export function makeRun(course,{speed=8,crashes=[3000,5000],name='Pilot'}={}){
  const route=routeFor(course),game=createGame(carried(route,speed,n=>crashes.includes(n)),course,AIR75_RATES);
  for(let i=0;i<60*400&&!game.finished;i++)game.step({roll:0,pitch:0,yaw:0,thr:0},1/60);
  if(!game.finished)throw new Error('the pilot did not finish');
  return {name,time:Math.round(1000*game.time)/1000,input:'radio',track:game.track};
}
if(import.meta.main){
  const course=await Bun.file(new URL('../web/courses/sample.json',import.meta.url)).json();
  console.log(JSON.stringify(makeRun(course)));
}
