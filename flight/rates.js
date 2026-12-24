/* Pilots' rates, as Betaflight keeps them. */
export const RATE_AXES=['roll','pitch','yaw'];
export const RATE_FIELDS=['rc_rate','srate','expo'];
export const RATE_KEYS=RATE_AXES.flatMap(axis=>RATE_FIELDS.map(field=>axis+'_'+field));
export const RATE_LIMIT=1998;
/* Betaflight's Actual rates: 70 deg/s at the centre, 750 roll and pitch, 700 yaw. */
export const AIR75_RATES=Object.freeze({
  type:'ACTUAL',roll_rc_rate:7,roll_srate:75,roll_expo:10,pitch_rc_rate:7,pitch_srate:75,pitch_expo:10,yaw_rc_rate:7,yaw_srate:70,yaw_expo:5,
});

export function rateBounds(type,field){
  if(field==='expo')return [0,100];
  if(field==='rc_rate')return type==='ACTUAL'?[1,200]:[1,255];
  return type==='ACTUAL'?[0,200]:[0,100];
}
function rateValue(v,fallback,type,field){
  const [min,max]=rateBounds(type,field);
  return Number.isFinite(v)?Math.max(min,Math.min(max,Math.round(v))):fallback;
}
export function normalRates(values){
  const type=values?.type==='ACTUAL'?'ACTUAL':'BETAFLIGHT',profile={type};
  for(const axis of RATE_AXES)for(const field of RATE_FIELDS){
    const key=axis+'_'+field, fallback=type==='ACTUAL'?AIR75_RATES[key]:{rc_rate:80,srate:60,expo:20}[field];
    profile[key]=rateValue(values?.[key],fallback,type,field);
  }
  return profile;
}
export function ratesCLI(profile){
  return ['set rates_type = '+profile.type,...RATE_KEYS.map(k=>'set '+k+' = '+profile[k])].join('\n')+'\n';
}

// Betaflight 4.5.1 fc/rc.c: the divisor uses stick magnitude before expo, after deadband.
export function bfRate(x,rc,sr,ex){
  const a=Math.abs(x), command=x*(1-ex)+x*a*a*a*ex;
  const rcRate=rc+14.54*Math.max(0,rc-2);
  return limitRate(200*rcRate*command*(1/Math.max(0.01,1-a*sr)));
}
function limitRate(rate){return Math.max(-RATE_LIMIT,Math.min(RATE_LIMIT,rate));}
export function rateAt(x,profile,axis){
  const rc=profile[axis+'_rc_rate'], max=profile[axis+'_srate'], expo=profile[axis+'_expo']/100;
  if(profile.type==='BETAFLIGHT')return bfRate(x,rc/100,max/100,expo);
  const centre=rc*10, movement=Math.max(0,max*10-centre);
  return limitRate(x*centre+movement*Math.abs(x)*(x**5*expo+x*(1-expo)));
}
