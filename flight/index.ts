/* What the fly page needs, bundled into web/flight.js by tools/build-flight.sh. */
import {createBfCore} from './bfcore.js';

export {createGame,STEP} from './game.ts';
export {AIR75_RATES,RATE_AXES,normalRates,rateBounds,rateAt} from './rates.js';
export {createRotorVoice,createAccelEstimator,paramsFor,washFrom} from './rotor.ts';

/* The flight core, from sim.wasm's bytes. */
export async function loadCore(bytes:BufferSource){
  const {instance}=await WebAssembly.instantiate(bytes,{env:{emscripten_notify_memory_growth:()=>{}}}),e=instance.exports as any;
  e._initialize?.();
  return createBfCore(e);
}
