/* Drives the public site in a real browser: today's course, its levels, past days, and nothing of tomorrow's.
   go build -o bin/ ./cmd/... && NODE_PATH=<folder with playwright> node tests/site.cjs [folder for pictures] */
const {chromium}=require('playwright'),{spawn}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const BUILDER='8095',PORT='8094',SITE=`http://localhost:${PORT}`,shots=process.argv[2];
const day=n=>new Date(Date.now()+n*864e5).toISOString().slice(0,10);

async function start(name,...args){
  const server=spawn(path.join(__dirname,'../bin',name),args,{stdio:['ignore','pipe','inherit']});
  await new Promise((up,down)=>{server.stdout.once('data',up);server.once('exit',()=>down(new Error(name+' stopped')));});
  return server;
}
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'lattice-')),servers=[];
  let browser;
  try{
    // Days can't be put in the past through the builder, so the schedule is written here.
    servers.push(await start('builder','-port',BUILDER,'-data',data));
    const names=['Tomorrow','Christmas box','Long shed','Tower','Old one'],schedule={};
    for(const [i,name] of names.entries()){
      const design={width:3-(i===3),length:3+(i===2),height:3+(i===3),cell:[4,4,4],gate:2,gates:9,seed:40+i,struts:85,walls:8};
      const answer=await fetch(`http://localhost:${BUILDER}/api/courses`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,design})});
      assert.equal(answer.status,200);
      schedule[day([1,0,-1,-2,-40][i])]=(await answer.json()).slug;
    }
    fs.writeFileSync(path.join(data,'schedule.json'),JSON.stringify(schedule));
    // Tower is from before the level sizes changed.
    const tower=path.join(data,'tower.json'),old=JSON.parse(fs.readFileSync(tower,'utf8'));
    for(const l of old.levels)l.id=l.id.replace('4m','3m').replace('2m','1m');
    fs.writeFileSync(tower,JSON.stringify(old));
    servers.push(await start('site','-addr','127.0.0.1:'+PORT,'-data',data,'-scores',path.join(data,'scores')));
    browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const page=await browser.newPage({viewport:{width:1280,height:800}}),errors=[];
    const watch=p=>{p.on('pageerror',e=>errors.push(String(e)));p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});};
    watch(page);
    const shot=async(name,p=page)=>{if(shots){await p.waitForTimeout(400);await p.screenshot({path:path.join(shots,name+'.png')});}};
    const level=id=>page.locator(`[data-level="${id}"]`),ready=(p=page)=>p.waitForSelector('#panel:not([hidden]) [aria-pressed=true]');

    await page.goto(SITE);await ready();
    assert.equal(await page.textContent('#name'),'Christmas box');
    assert.match(await page.textContent('#date'),/, today$/);
    assert.match(await page.textContent('#next'),/next course opens at/);
    assert.equal(await page.locator('#levels button').count(),9);
    assert.equal(await level('6m-100').getAttribute('aria-pressed'),'true');
    await shot('site-today');

    // Picking a level shows it, goes in the address, and is what Fly flies; it is still picked on another day.
    await level('2m-50').click();
    assert.match(await page.textContent('#about'),/9 gates about 1 m wide, in a lattice 6 × 6 m/);
    assert.match(page.url(),new RegExp(`course=${day(0)}&level=2m-50$`));
    await shot('site-hard');
    await page.click('#fly');await page.waitForSelector('#card:not([hidden])');
    assert.equal(await page.textContent('#title'),'Christmas box, 2 m cells, 50% gates');
    await shot('site-fly-card');
    await page.click('#go');await page.keyboard.down('w');await page.waitForTimeout(700);await page.keyboard.up('w');
    await shot('site-fly-2m');

    // A best kept while flying shows on its own square only.
    await page.evaluate(async()=>{
      const d=await import('./day.js'),q=new URLSearchParams(location.search),c=d.courseAt(await d.courseFile(q.get('course')),q.get('level'));
      d.keepBest(c,'radio',{time:73.456,splits:[]});d.keepBest(c,'keyboard',{time:99,splits:[]});
    });
    await page.goto(SITE);await ready();
    assert.equal(await level('2m-50').getAttribute('aria-pressed'),'true');
    assert.match(await level('2m-50').textContent(),/you 1:13\.46$/);
    assert.equal(await page.locator('#levels small:not(:empty)').count(),1);
    assert.match(await page.textContent('#none'),/Be the first/);

    // Fly it, with a stand-in for the quad that follows the way round, and go on the table.
    const real=fs.readFileSync(path.join(__dirname,'../web/flight.js'),'utf8');assert.match(real,/\n  createGame,/);
    const pilot=fs.readFileSync(path.join(__dirname,'pilot.js'),'utf8').replaceAll('../web/','./');
    await page.route('**/pilot.js',r=>r.fulfill({contentType:'text/javascript',body:pilot}));
    await page.route('**/flight.js',r=>r.fulfill({contentType:'text/javascript',body:`import {carried,routeFor} from './pilot.js';`+real.replace(/\n  createGame,/,'\n  flown as createGame,')+`
      function flown(_core,course,rates){
        const route=[],speed=+(sessionStorage.speed??20),g=createGame(carried(route,speed),course,rates),again=g.restart;
        g.restart=()=>{route.splice(0,Infinity,...routeFor(course));again();};
        return g;
      }`}));
    // Slow software drawing must not end the run, so a frame's gap is hidden from the page.
    await page.addInitScript(()=>{const raf=requestAnimationFrame.bind(window);let t=0;window.requestAnimationFrame=f=>raf(()=>f(t+=1000/60));performance.now=()=>t;});
    const fly=async speed=>{
      await page.evaluate(v=>{sessionStorage.speed=v;},speed);
      await page.goto(`${SITE}/fly.html?course=${day(0)}&level=2m-50`);await page.waitForSelector('#card:not([hidden])');
      await page.click('#go');await page.waitForSelector('#card:not([hidden])');await page.waitForSelector('#sign:not([hidden])');
      const now=await page.evaluate(()=>performance.now());await page.waitForFunction(t=>performance.now()>t+800,now); // keys just after the finish don't count
    };
    const lines=at=>page.locator(`${at} tr`).evaluateAll(rows=>rows.map(r=>[r.cells[0].textContent,r.cells[1].textContent]));
    await fly(20);
    assert.equal(await page.textContent('#rank'),'First place! Your name:');
    await page.fill('#who','<b>');await page.keyboard.press('Enter');
    await page.waitForFunction(()=>/Not saved: give a name/.test(document.getElementById('placed').textContent));
    await page.fill('#who','');await page.keyboard.type('Ada R');await shot('site-name');await page.keyboard.press('Enter');
    await page.waitForFunction(()=>/Ada R is number 1/.test(document.getElementById('placed').textContent));
    await fly(15);assert.equal(await page.inputValue('#who'),'Ada R');
    assert.equal(await page.textContent('#rank'),'Number 2! Your name:');
    await page.keyboard.press('Enter');await page.waitForSelector('#scores .mine');await shot('site-placed');
    // The table can't be had, then the answer to the run is cut short: the name can still go on, once.
    await page.route('**/api/scores/**',r=>r.request().method()==='GET'?r.fulfill({status:503}):r.continue());
    await fly(24);assert.match(await page.textContent('#rank'),/^Your name, for the score table/);
    let cut=true;
    await page.route('**/api/scores/*/*',async r=>{if(!cut)return r.continue();cut=false;await r.fetch();await r.fulfill({status:200,contentType:'application/json',body:'{"rank":'});});
    await page.fill('#who','Zoë');await page.keyboard.press('Enter');
    await page.waitForFunction(()=>/Try again/.test(document.getElementById('placed').textContent));
    await page.keyboard.press('Enter');await page.waitForSelector('#scores .mine');await page.unroute('**/api/scores/**');
    assert.deepEqual(await lines('#scores'),[['1','Zoë'],['2','Ada R'],['3','Ada R']]);
    await page.click('#look');await ready();
    assert.deepEqual(await lines('#scores'),[['1','Zoë'],['2','Ada R'],['3','Ada R']]);
    assert.match(await level('2m-50').textContent(),/^\d+\.\d\dZoëyou /);
    assert.equal(await page.locator('#scores [aria-label="flown on the day"]').count(),3);
    await shot('site-scores');
    errors.splice(0,Infinity,...errors.filter(e=>!/400|503/.test(e))); // the refused name and the lost table

    await page.click('#history');await page.waitForSelector('.month a');
    assert.deepEqual(await page.locator('.month a span').allTextContents().then(t=>t.sort()),['Christmas box','Long shed','Old one','Tower']);
    await shot('site-history');
    await page.locator('.month a',{hasText:'Tower'}).click();await ready();
    assert.equal(await page.textContent('#name'),'Tower');assert.equal(await page.textContent('#next'),'');
    assert.ok(await page.isVisible('#today'));
    assert.deepEqual(await page.locator('#levels [scope=row]').allTextContents(),['6 m','3 m','1 m']);
    assert.equal(await level('6m-100').getAttribute('aria-pressed'),'true'); // it hasn't got the level picked before

    const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,deviceScaleFactor:2});watch(phone);
    await phone.goto(SITE);await ready(phone);await shot('site-phone',phone);
    assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),390);
    await phone.goto(SITE+'/history.html');await phone.waitForSelector('.month a');await shot('site-phone-history',phone);
    assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),390);
    assert.deepEqual(errors,[]);

    await page.goto(`${SITE}/?course=${day(1)}`);await page.waitForFunction(()=>/no course/.test(document.getElementById('message').textContent));
    for(const url of ['/courses/tomorrow.json',`/courses/${day(1)}.json`,'/builder/'])assert.equal((await fetch(SITE+url)).status,404,url);
    console.log('site: all checks passed');
  }finally{await browser?.close();servers.forEach(s=>s.kill());fs.rmSync(data,{recursive:true});}
})().catch(e=>{console.error(e);process.exit(1);});
