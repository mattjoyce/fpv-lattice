import {expect,test} from 'bun:test';
import {BASELINE,RANGES,paramsFor} from '../flight/rotor.ts';

test('the size setting runs from the whoop as tuned, ever deeper, inside the ranges',()=>{
  expect(paramsFor({})).toEqual({...BASELINE});
  const pitch=[0,0.25,0.5,0.75,1].map(size=>paramsFor({size}).fsMax);
  expect(pitch).toEqual([720,570,420,330,240]);
  for(const size of [0,0.5,1])for(const [k,v] of Object.entries(paramsFor({size,character:0}))){
    expect(v).toBeGreaterThanOrEqual(RANGES[k][0]);expect(v).toBeLessThanOrEqual(RANGES[k][1]);
  }
});
