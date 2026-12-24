/* The sticks: a radio or game controller when one is there, else the keyboard. Readings are roll, pitch (forward +) and yaw, -1 to 1,
   and thr, 0 to 1. How a controller's axes are used is kept for each kind of controller by its id. */
export const CHANNELS=[['roll','Roll','right'],['pitch','Pitch','forward'],['thr','Throttle','up'],['yaw','Yaw','right']];
const axis=(i,inv=false)=>({i,inv});
/* A radio sends aileron, elevator, throttle, rudder. A game controller in mode 2 has throttle and yaw on the left; its sticks read down as +. */
const RADIO={roll:axis(0),pitch:axis(1),thr:axis(2),yaw:axis(3),restart:-1};
const CONTROLLER={roll:axis(2),pitch:axis(3,true),thr:axis(1,true),yaw:axis(0),restart:0};
const KEY_PUSH=0.55, KEY_YAW=0.45, KEY_EASE=0.08; // stick a held key gives, and s to get most of the way there
const KEY_THR=0.6;                                // throttle a second

export const defaults=pad=>structuredClone(pad.mapping==='standard'?CONTROLLER:RADIO);
export const findPad=()=>[...navigator.getGamepads?.()??[]].find(p=>p?.connected&&p.axes.length>=4)??null;
export function readPad(pad,map){
  const v=({i,inv})=>Math.max(-1,Math.min(1,(pad.axes[i]??0)*(inv?-1:1)));
  return {roll:v(map.roll),pitch:v(map.pitch),yaw:v(map.yaw),thr:(v(map.thr)+1)/2};
}

export function createKeys(){
  const held=new Set(),stick={roll:0,pitch:0,yaw:0,thr:0};
  addEventListener('keydown',e=>{
    if(e.target.closest?.('input,select,dialog')||e.ctrlKey||e.metaKey||e.altKey)return;
    held.add(e.code);
    if(e.code.startsWith('Arrow'))e.preventDefault();
  });
  addEventListener('keyup',e=>held.delete(e.code));
  addEventListener('blur',()=>held.clear());
  const pull=(plus,minus)=>held.has(plus)-held.has(minus);
  return {
    read(dt){
      const k=1-Math.exp(-dt/KEY_EASE),ease=(name,to)=>{stick[name]+=(to-stick[name])*k;};
      ease('roll',KEY_PUSH*pull('ArrowRight','ArrowLeft'));ease('pitch',KEY_PUSH*pull('ArrowUp','ArrowDown'));
      ease('yaw',KEY_YAW*pull('KeyD','KeyA'));
      stick.thr=Math.max(0,Math.min(1,stick.thr+dt*KEY_THR*pull('KeyW','KeyS')));
      return {...stick};
    },
    reset(){stick.roll=stick.pitch=stick.yaw=stick.thr=0;},
  };
}

/* The axis that moved most from where it was, and whether it went down for a push the pilot calls up; null while nothing has moved. */
export function movedAxis(before,now){
  let best=null,most=0.5;
  now.forEach((v,i)=>{const d=v-(before[i]??0);if(Math.abs(d)>most){most=Math.abs(d);best={i,inv:d<0};}});
  return best;
}
