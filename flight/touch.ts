// Wall and ceiling contact classes: whether touching a wall or the underside of something overhead is a touch, a knock or a
// crash, from the speed into the surface and the quad's tilt. A stateless leaf: numbers in, a class out.

/* First guesses, to tune by flying. vn is the speed along the surface's normal into it (m/s); tilt is the angle between the quad's
   up and world up. A touch and a knock bounce; a crash is the crash as before (Strict makes every contact one). */
const TOUCH_VN=2;               // m/s into the surface below which a level quad only touches
const KNOCK_VN=4;               // m/s below which a level quad is knocked about but flies on; at or above it, a crash
const TILT_EASY=15;             // ° of tilt up to which both limits hold in full; past it they ease down together (the props hit first)
const TOUCH_TILT=35;            // ° of tilt at or past which there is no touch, only a knock or a crash
const CRASH_TILT=60;            // ° of tilt at or past which any contact is a crash
const RESTITUTION=0.2;          // of the speed into the surface, given back outward
const PUSH_CLEAR=0.02;          // m the quad is put outside its padded wall (or under the padded ceiling), so the next step is clear
const TOUCH_SPIN=150;           // °/s of spin per m/s into the surface, tipping the top away from it: a touch at 1.5 m/s tips ~5°
const KNOCK_SPIN=350;           // °/s per m/s for a knock: at 3 m/s ~22°. The flight model's 25 ms rate lag turns a spin into a tip.
const TOUCH_QUIET=0.4;          // s of flying after a touch or knock in which another of no higher class is not reported again

const TOUCH=1, KNOCK=2, CRASH=3; // touchClass's answers

/* 1 at TILT_EASY and below, easing smoothly to 0 at CRASH_TILT; tilt in degrees. */
function tiltEase(tilt:number):number {
  const t=Math.min(1,Math.max(0,(tilt-TILT_EASY)/(CRASH_TILT-TILT_EASY)));
  return 1-t*t*(3-2*t);
}
/* The speeds into the surface (m/s) under which a contact at this tilt (degrees) is a touch, and a knock; both 0 when it can only crash. */
function touchLimits(tilt:number):[number,number] {
  if(!(tilt<CRASH_TILT))return [0,0];
  const e=tiltEase(tilt);
  return [tilt<TOUCH_TILT?TOUCH_VN*e:0,KNOCK_VN*e];
}
/* TOUCH, KNOCK or CRASH for a contact at vn m/s into the surface (0 or less: sliding along it or leaving) and tilt degrees. */
function touchClass(vn:number,tilt:number):number {
  const [touch,knock]=touchLimits(tilt),v=Math.max(0,vn);
  if(v<touch)return TOUCH;
  if(v<knock)return KNOCK;
  return CRASH;
}
/* The spin (rad/s) a touch or knock at vn m/s gives the quad. */
function touchSpin(cls:number,vn:number):number {
  return (cls===KNOCK?KNOCK_SPIN:cls===TOUCH?TOUCH_SPIN:0)*Math.max(0,vn)*Math.PI/180;
}

export {TOUCH_VN, KNOCK_VN, TILT_EASY, TOUCH_TILT, CRASH_TILT, RESTITUTION, PUSH_CLEAR, TOUCH_SPIN, KNOCK_SPIN, TOUCH_QUIET};
export {TOUCH, KNOCK, CRASH, tiltEase, touchLimits, touchClass, touchSpin};
