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
    servers.push(await start('site','-addr','127.0.0.1:'+PORT,'-data',data));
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
    await level('1m-50').click();
    assert.match(await page.textContent('#about'),/9 gates about 0\.5 m wide, in a lattice 3 × 3 m/);
    assert.match(page.url(),new RegExp(`course=${day(0)}&level=1m-50$`));
    await shot('site-hard');
    await page.click('#fly');await page.waitForSelector('#card:not([hidden])');
    assert.equal(await page.textContent('#title'),'Christmas box, 1 m cells, 50% gates');
    await shot('site-fly-card');
    await page.click('#go');await page.keyboard.down('w');await page.waitForTimeout(700);await page.keyboard.up('w');
    await shot('site-fly-1m');

    // A best kept while flying shows on its own square only.
    await page.evaluate(async()=>{
      const d=await import('./day.js'),q=new URLSearchParams(location.search),c=d.courseAt(await d.courseFile(q.get('course')),q.get('level'));
      d.keepBest(c,'radio',{time:73.456,splits:[]});d.keepBest(c,'keyboard',{time:99,splits:[]});
    });
    await page.goto(SITE);await ready();
    assert.equal(await level('1m-50').getAttribute('aria-pressed'),'true');
    assert.match(await level('1m-50').textContent(),/^1:13\.46your best$/);
    assert.equal(await page.locator('#levels small:not(:empty)').count(),1);

    await page.click('#history');await page.waitForSelector('.month a');
    assert.deepEqual(await page.locator('.month a span').allTextContents().then(t=>t.sort()),['Christmas box','Long shed','Old one','Tower']);
    await shot('site-history');
    await page.locator('.month a',{hasText:'Tower'}).click();await ready();
    assert.equal(await page.textContent('#name'),'Tower');assert.equal(await page.textContent('#next'),'');
    assert.ok(await page.isVisible('#today'));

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
