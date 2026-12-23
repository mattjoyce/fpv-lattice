/* Drives the builder and viewer in a real browser, on a builder it starts itself with an empty folder.
   go build -o bin/builder ./cmd/builder && NODE_PATH=<folder with playwright> node tests/browser.cjs [folder for pictures] */
const {chromium}=require('playwright'),{spawn}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const PORT='8097',SITE=`http://localhost:${PORT}`,shots=process.argv[2];

(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'lattice-'));
  const server=spawn(path.join(__dirname,'../bin/builder'),['-port',PORT,'-data',data],{stdio:['ignore','pipe','inherit']});
  await new Promise((up,down)=>{server.stdout.once('data',up);server.once('exit',()=>down(new Error('the builder stopped')));});
  const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage({viewport:{width:1400,height:900}}),errors=[];
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('dialog',d=>d.accept());
    const shot=async name=>{if(shots)await page.screenshot({path:path.join(shots,name+'.png')});};
    const status=()=>page.textContent('#status'),count=()=>page.locator('#gates li').count();
    const settle=()=>page.waitForTimeout(500);
    await page.goto(SITE+'/builder/');await settle();
    assert.deepEqual(errors,[]);
    assert.equal(await count(),10,await status());
    await shot('builder');

    // A click in the layer adds a gate, and Undo takes it off again.
    await page.click('[data-tool=gate]');await settle();
    const box=await page.locator('#view canvas').boundingBox();
    let hit=null;
    search:for(let y=0.35;y<0.75;y+=0.06)for(let x=0.3;x<0.7;x+=0.05){
      await page.mouse.move(box.x+x*box.width,box.y+y*box.height);
      if(await page.locator('#view canvas').evaluate(c=>c.style.cursor)==='pointer'){
        await page.mouse.down();await page.mouse.up();await settle();
        if(await count()===11){hit=[x,y];break search;}
      }
    }
    assert.ok(hit,'no click placed a gate');
    assert.ok(await page.isVisible('#edited'));
    await shot('adjusted');
    // A drag turns the view and places nothing.
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
    await page.mouse.move(box.x+box.width/2+200,box.y+box.height/2+30,{steps:8});await page.mouse.up();await settle();
    assert.equal(await count(),11);

    await page.fill('[name=name]','Test course');await page.click('#form button:not([type])');await settle();
    assert.match(await status(),/Saved Test course/);
    await page.click('#undo');await settle();
    assert.equal(await count(),10);
    await page.click('button:text("Open")');await settle();
    assert.equal(await count(),11,'the saved course lost its hand-placed gate');
    await page.click('#roll');await settle();
    assert.equal(await count(),11);assert.ok(!await page.isVisible('#edited'));

    // Settings that don't fit are fitted or explained.
    for(const n of ['cw','cl','ch']){await page.fill(`[name=${n}]`,'2');await page.press(`[name=${n}]`,'Tab');await settle();}
    assert.equal(await page.inputValue('[name=gate]'),'1.5');
    await page.check('[name=full]');await settle();
    assert.match(await status(),/11 gates/);
    await shot('full-face');
    for(let i=0;i<8;i++){await page.locator('#gates li button:last-child').first().click();await settle();}
    assert.equal(await count(),4);assert.match(await status(),/gates must be 4/);

    await page.locator('#saved input[type=date]').fill('2999-01-01');await page.press('#saved input[type=date]','Enter');await settle();
    assert.match(await status(),/is on 2999-01-01/);

    const wheel=async(p,url)=>{
      await p.goto(url);await p.waitForTimeout(500);
      const c=p.locator('#view canvas'),was=await c.screenshot();
      assert.equal(await p.textContent('#message'),'');
      await p.mouse.move(180,300);await p.mouse.wheel(0,-400);await p.waitForTimeout(700);
      assert.ok(!was.equals(await c.screenshot()),'the wheel did not zoom');
      await p.click('#reset');await p.waitForTimeout(500);
      assert.ok(was.equals(await c.screenshot()),'Reset view did not go back');
    };
    await wheel(page,SITE+'/?course=test-course');await shot('viewer');
    const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,deviceScaleFactor:2});
    phone.on('pageerror',e=>errors.push(String(e)));
    await wheel(phone,SITE+'/');
    if(shots)await phone.screenshot({path:path.join(shots,'phone.png')});
    await phone.goto(SITE+'/?course=none');await phone.waitForTimeout(300);
    assert.match(await phone.textContent('#message'),/no course/);
    assert.deepEqual(errors,[]);
    console.log('browser: all checks passed');
  }finally{await browser.close();server.kill();fs.rmSync(data,{recursive:true});}
})().catch(e=>{console.error(e);process.exit(1);});
