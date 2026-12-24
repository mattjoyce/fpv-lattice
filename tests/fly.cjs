/* Flies the page in a real browser with a made-up radio and with the keyboard, on a builder it starts itself.
   go build -o bin/builder ./cmd/builder && NODE_PATH=<folder with playwright> node tests/fly.cjs [folder for pictures] */
const {chromium}=require('playwright'),{spawn}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const PORT='8096',SITE=`http://localhost:${PORT}`,shots=process.argv[2];

(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'lattice-'));
  const server=spawn(path.join(__dirname,'../bin/builder'),['-port',PORT,'-data',data],{stdio:['ignore','pipe','inherit']});
  await new Promise((up,down)=>{server.stdout.once('data',up);server.once('exit',()=>down(new Error('the builder stopped')));});
  const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage({viewport:{width:1100,height:700}}),errors=[];
    page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    const shot=async name=>{if(shots)await page.screenshot({path:path.join(shots,name+'.png')});};
    const clock=async()=>Number(await page.textContent('#clock')),wait=ms=>page.waitForTimeout(ms);
    // Slow software drawing must not end the run, so a frame's gap is hidden from the page.
    await page.addInitScript(()=>{
      window.radio=null;navigator.getGamepads=()=>[window.radio];
      const raf=requestAnimationFrame.bind(window);let t=0;
      window.requestAnimationFrame=f=>raf(()=>f(t+=1000/60));performance.now=()=>t;
      window.sounds=[];const Audio=window.AudioContext;window.AudioContext=class extends Audio{constructor(){super();window.sounds.push(this);}};
    });
    await page.goto(SITE+'/fly.html');await page.waitForSelector('#card:not([hidden])');
    assert.match(await page.textContent('#input'),/keyboard/);
    await shot('fly-ready');

    // The keyboard: throttle up leaves the ground, R starts again.
    await page.click('#go');await page.keyboard.down('w');await wait(1500);
    assert.match(await page.textContent('#marker'),/START/);
    await page.keyboard.up('w');await page.keyboard.press('r');await wait(100);
    assert.equal(await clock(),0);

    // A radio plugged in takes over, and won't arm until its throttle is down.
    await page.evaluate(()=>{window.radio={id:'Test radio',index:0,connected:true,mapping:'',axes:[0,0,0.4,0,0],buttons:[{pressed:false,value:0}]};});
    await wait(400);assert.match(await page.textContent('#note'),/Lower the throttle/);
    // Fly it by its own numbers: up, then forward through START and on into the lattice.
    await page.evaluate(()=>{
      const axes=window.radio.axes;axes[2]=-1;
      window.dispatchEvent(new Event('gamepadconnected'));
    });
    await wait(300);
    const set=(k,v)=>page.evaluate(([k,v])=>{window.radio.axes[k]=v;},[k,v]);
    await set(2,-0.2);await wait(350);await set(1,0.25);await wait(250);await set(1,0);
    for(let i=0;i<40&&await clock()===0;i++)await wait(100);
    await shot('fly-air');
    // Another controller taking over starts the run again, disarmed, on its trigger throttle.
    await page.evaluate(()=>{
      window.first=window.radio;const buttons=Array.from({length:16},()=>({pressed:false,value:0}));buttons[7]={pressed:true,value:0.9};
      window.radio={id:'Test pad',index:1,connected:true,mapping:'standard',axes:[0,0,0,0],buttons};
    });
    await wait(300);assert.equal(await clock(),0);assert.match(await page.textContent('#note'),/Lower the throttle/);
    await page.evaluate(()=>{window.radio.buttons[7]={pressed:false,value:0};});
    await page.waitForFunction(()=>!/Lower/.test(document.getElementById('note').textContent));
    await page.evaluate(()=>{window.radio=window.first;window.radio.axes[2]=-1;});await wait(200);

    // Settings: moving a stick sets its axis; rates keep and change type.
    await page.keyboard.press('Escape');await page.waitForSelector('#settings[open]');await wait(200);
    await page.locator('#axes button').nth(3).click();await set(4,-0.9);await wait(200);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage['fpv-lattice']).pads['Test radio'].yaw),{i:4,inv:true});
    const centre=page.getByLabel('roll Centre, °/s');
    assert.equal(await centre.inputValue(),'70');await centre.fill('120');await centre.press('Tab');
    await shot('fly-settings');
    assert.equal(await page.inputValue('#tone'),'0.5');await page.focus('#tone');await page.keyboard.press('Home');
    await page.focus('#volume');await page.keyboard.press('ArrowRight');
    // The sample is playing. Hiding the page stops the sound, and coming back starts it.
    const hide=hidden=>page.evaluate(h=>{Object.defineProperty(document,'hidden',{value:h,configurable:true});document.dispatchEvent(new Event('visibilitychange'));},hidden);
    const sound=state=>page.waitForFunction(s=>window.sounds.at(-1)?.state===s,state);
    await sound('running');await hide(true);await sound('suspended');await hide(false);await sound('running');
    await page.getByRole('button',{name:'Done'}).click();
    await page.reload();await page.waitForSelector('#card:not([hidden])');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage['fpv-lattice']).rates.roll_rc_rate),12);
    await page.click('#setup');
    assert.deepEqual([await page.inputValue('#tone'),await page.inputValue('#volume')],['0','0.55']);
    await page.getByRole('button',{name:'Done'}).click();

    // The finish: a stand-in game flies each gate in turn, the second run faster than the first.
    const real=fs.readFileSync(path.join(__dirname,'../web/flight.js'),'utf8');assert.match(real,/\n  createGame,/);
    await page.route('**/flight.js',r=>r.fulfill({contentType:'text/javascript',body:real.replace(/\n  createGame,/,'\n  quick as createGame,')+`
      function quick(core,course,rates){
        const g=createGame(core,course,rates),n=course.targets.length;let t=0,pace=1.2,flown,splits,done;
        const restart=()=>{t=0;pace/=2;flown=Array(n).fill(false);splits=[];done=false;};restart();
        return {restart,get pose(){return g.pose;},get state(){return g.state;},crashes:1,armed:true,get flown(){return flown;},get splits(){return splits;},
          get time(){return done?splits.at(-1):t;},get started(){return t>0;},get finished(){return done;},
          step(){const out=t?[]:[{type:'start'}];t+=1/60;
            while(!done&&t>=pace*(splits.length+1)){const i=splits.length;flown[i]=true;splits.push(pace*(i+1));out.push({type:'gate',i,n:i+1,time:splits[i]});
              if(i+1===n){done=true;out.push({type:'finish',time:splits[i]});}}
            return out;}};
      }`}));
    await page.reload();await page.waitForSelector('#card:not([hidden])');await page.click('#go');
    // Enter held as the run ends must not press Fly again.
    await page.keyboard.down('Enter');await page.waitForSelector('#card:not([hidden])');
    for(let i=0;i<5;i++)await page.keyboard.down('Enter');
    await wait(100);await page.keyboard.up('Enter');
    assert.ok(await page.isVisible('#card'));
    assert.equal(await page.textContent('#title'),'3.00 s');assert.match(await page.textContent('#text'),/All 10 gates with 1 crash \(\+2 s\)\. Your first time/);
    await shot('fly-finish');
    await page.click('#go');await wait(800);
    assert.match(await page.textContent('#split'),/^−/);
    await page.waitForSelector('#card:not([hidden])');
    assert.match(await page.textContent('#text'),/best yet, by 1\.50 s/);assert.equal(await page.locator('#splits li').count(),10);
    await page.unroute('**/flight.js');

    // Every Look and Fly link goes where it says.
    await page.click('#look');await page.waitForSelector('#fly[href]');await page.click('#fly');await page.waitForSelector('#card:not([hidden])');
    await page.goto(SITE+'/fly.html?course=none');await wait(300);
    assert.match(await page.textContent('#message'),/no course/);
    assert.deepEqual(errors.filter(e=>!/404/.test(e)),[]);
    console.log('fly: all checks passed');
  }finally{await browser.close();server.kill();fs.rmSync(data,{recursive:true});}
})().catch(e=>{console.error(e);process.exit(1);});
