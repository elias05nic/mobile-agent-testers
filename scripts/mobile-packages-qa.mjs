import fs from 'node:fs';
import {request as httpRequest} from 'node:http';
import {execFileSync} from 'node:child_process';
const base='https://tuanichat.com',p=process.env.QA_PLATFORM,out='evidence',results=[];
fs.mkdirSync(out,{recursive:true});
let ctx,page,device,sid,browser;
async function wd(method,path,body){
 const wire=body?JSON.stringify(body):null;
 const r=await new Promise((resolve,reject)=>{
  const req=httpRequest('http://127.0.0.1:4723'+path,{method,agent:false,headers:{'Content-Type':'application/json',...(wire?{'Content-Length':Buffer.byteLength(wire)}:{})}},res=>{
   let text='';res.setEncoding('utf8');res.on('data',c=>text+=c);res.on('error',e=>{clearTimeout(timer);reject(e);});res.on('end',()=>{clearTimeout(timer);resolve({ok:res.statusCode>=200&&res.statusCode<300,text});});
  });
  const timer=setTimeout(()=>req.destroy(Object.assign(new Error('Safari request timeout'),{code:'QA_WD_TIMEOUT'})),path==='/session'?600000:90000);
  req.on('error',e=>{clearTimeout(timer);reject(e);});req.end(wire);
 });
  const j=JSON.parse(r.text);if(!r.ok||j.value?.error){let detail=String(j.value?.message||j.value?.error||'');for(const account of JSON.parse(process.env.QA_ACCOUNTS||'[]'))for(const key of ['email','password'])if(account[key])detail=detail.split(account[key]).join('[redacted]');detail=detail.replace(/eyJ[A-Za-z0-9._-]+|[A-Za-z0-9_-]{80,}/g,'[redacted]').slice(0,1200);fs.writeFileSync(out+'/safari-command-error.json',JSON.stringify({command:path.split('/').pop(),error:j.value?.error,message:detail},null,2));throw Error('Safari command failed: '+path.split('/').pop()+' '+String(j.value?.error||''));}return j.value;
}
async function js(script,arg=null){if(p==='android')return page.evaluate(new Function('arg',script),arg);const path='/session/'+sid+'/execute/sync',key='qaResult'+Date.now()+Math.random().toString(36).slice(2);let polls=0,lastState='not-started';try{await wd('POST',path,{script:"var arg=arguments[0],key=arguments[1];window[key]={done:false};try{Promise.resolve((function(arg){"+script+"\n})(arg)).then(v=>{window[key]={done:true,value:v===undefined?null:v};},e=>{window[key]={done:true,value:{qaError:String(e)}};});}catch(e){window[key]={done:true,value:{qaError:String(e)}};}return null;",args:[arg,key]});const deadline=Date.now()+60000;while(Date.now()<deadline){const r=await wd('POST',path,{script:'return window[arguments[0]]||null;',args:[key]});polls++;lastState=r===null?'missing':r?.done?'done':'pending';if(r?.done)return r.value;if(r===null)throw Error('Safari page reloaded during operation');await new Promise(resolve=>setTimeout(resolve,500));}throw Error('Safari page operation timed out');}catch(e){let pageState=null;try{pageState=await wd('POST',path,{script:'return {ready:document.readyState,origin:location.origin,path:location.pathname};',args:[]});}catch{}fs.writeFileSync(out+'/safari-page-operation.json',JSON.stringify({phase:script.includes('/apituanichat/login')?'qa-login':'page-operation',polls,lastState,page:pageState,error:e.message},null,2));throw e;}finally{try{await wd('POST',path,{script:'delete window[arguments[0]];return null;',args:[key]});}catch{}}}
async function go(url){if(p==='android')await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});else await wd('POST','/session/'+sid+'/url',{url});}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function check(ok,name){results.push({name,pass:!!ok});console.log((ok?'PASS ':'FAIL ')+name);if(!ok)throw Error(name);}
async function snap(name){if(p==='android')await page.screenshot({path:out+'/'+name+'.png'});else fs.writeFileSync(out+'/'+name+'.png',Buffer.from(await wd('GET','/session/'+sid+'/screenshot'),'base64'));}
async function api(path,token){return js("return fetch(arg.path,{headers:{Authorization:'Bearer '+arg.token,Accept:'application/json'}}).then(async r=>({status:r.status,data:(r.headers.get('content-type')||'').includes('json')?await r.json():null}));",{path,token});}
try{
 const accounts=JSON.parse(process.env.QA_ACCOUNTS||'[]');check(accounts.length===3,'Tres cuentas QA configuradas');
 if(p==='android'){
  const {_android}=await import('playwright');
  execFileSync('adb',['shell','am','set-debug-app','--persistent','com.android.chrome']);
  [device]=await _android.devices({omitDriverInstall:true});if(!device)throw Error('Android unavailable');
  if(process.env.QA_PUSH==='true'){
   const {chromium}=await import('playwright');
   execFileSync('adb',['shell','pm','grant','com.android.chrome','android.permission.POST_NOTIFICATIONS']);
   await device.shell('am force-stop com.android.chrome');
   await device.shell('echo _ --no-first-run --disable-fre --no-default-browser-check --remote-debugging-socket-name=chrome_devtools_remote > /data/local/tmp/chrome-command-line');
   await device.shell('am start -a android.intent.action.VIEW -d about:blank com.android.chrome');
   execFileSync('adb',['forward','tcp:9222','localabstract:chrome_devtools_remote']);
   for(let attempt=0;attempt<40;attempt++){try{const r=await fetch('http://127.0.0.1:9222/json/version');if(r.ok)break;}catch{}await wait(500);}
   browser=await chromium.connectOverCDP('http://127.0.0.1:9222',{timeout:30000});ctx=browser.contexts()[0];
  }else{ctx=await device.launchBrowser({args:['--no-first-run','--disable-fre']});}
  await wait(2500);page=ctx.pages().find(t=>!t.isClosed());if(!page)page=await ctx.waitForEvent('page',{timeout:10000}).catch(()=>null);if(!page)page=await ctx.newPage();
 }else{
  const selected=JSON.parse(fs.readFileSync(out+'/device.json','utf8'));
  console.log('Starting iPhone XCUITest session (maximum 600 seconds)');
  const v=await wd('POST','/session',{capabilities:{alwaysMatch:{platformName:'iOS',browserName:'Safari','appium:automationName':'XCUITest','appium:deviceName':selected.device.name,'appium:platformVersion':selected.runtime.split('iOS-')[1].replaceAll('-','.'),'appium:isHeadless':true,'appium:usePrebuiltWDA':true,'appium:derivedDataPath':'/tmp/wda-qa-'+process.env.PHONE,'appium:showXcodeLog':true,'appium:wdaStartupRetries':1,'appium:wdaLaunchTimeout':360000,'appium:webviewConnectTimeout':90000,'appium:autoAcceptAlerts':true,'appium:newCommandTimeout':180}}}).finally(()=>{try{let log=fs.readFileSync('/tmp/appium-qa.log','utf8').split('\n').filter(line=>!line.includes('QA_ACCOUNTS')).join('\n');for(const account of JSON.parse(process.env.QA_ACCOUNTS||'[]'))for(const key of ['email','password'])if(account[key])log=log.split(account[key]).join('[redacted]');log=log.replace(/eyJ[A-Za-z0-9._-]+|[A-Za-z0-9_-]{80,}/g,'[redacted]');fs.writeFileSync(out+'/appium-session-setup.log',log.slice(-100000));}catch{}});sid=v.sessionId;if(!sid)throw Error('Safari session unavailable');await wd('POST','/session/'+sid+'/timeouts',{script:60000});
 }
 const slot=Number(process.env.PHONE||1);const selected=process.env.QA_PUSH==='true'?[accounts.find(a=>a.persona==='conductor')]:slot===1?accounts:[accounts[(slot-2+(p==='android'?0:1))%accounts.length]];
 for(const a of selected){
  await go(base+'/?page=login');await wait(3000);
  let response;for(let attempt=0;attempt<2;attempt++){try{response=await js("return fetch('/apituanichat/login',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(arg)}).then(async r=>({status:r.status,data:(r.headers.get('content-type')||'').includes('json')?await r.json():null}));",{email:a.email,password:a.password});break;}catch(e){if(attempt||e.message!=='Safari page reloaded during operation')throw e;console.log('QA login page reloaded; retrying once after navigation settles');await go(base+'/?page=login');await wait(5000);}}const login=response.data||{};
  check(response.status===200&&!!login.token&&!!login.user_id,a.persona+': autenticacion QA HTTP '+response.status);
  await go(base+'/?page=login');
  await js('localStorage.clear();for(const [k,v] of Object.entries(arg))localStorage.setItem(k,v);',{token:login.token,userId:String(login.user_id),userEmail:a.email,rol:login.rol,userData:JSON.stringify({...login,id:login.user_id})});
  await go(base+'/?page='+(a.persona==='conductor'?'ride':'compras'));
  let body='';for(let attempt=0;attempt<30;attempt++){
   await js("for(const b of document.querySelectorAll('button'))if(b.textContent.trim()==='Ya la tengo instalada')b.click();");
   body=await js("const ds=[document];for(const f of document.querySelectorAll('iframe')){try{if(f.contentDocument)ds.push(f.contentDocument);}catch{}}return ds.map(d=>d.body?.innerText||'').join(' ');");
   if(body.length>80&&(a.persona==='conductor'?/Paquetes|Viajes|Conductor|servicio/i:/Mis compras|Mi tienda|compras|Pedidos/i).test(body))break;
   await wait(1000);
  }
  check(body.length>80,a.persona+': interfaz cargada');check(await js("return localStorage.getItem('userId')===arg;",String(login.user_id)),a.persona+': sesion conservada');
  if(a.persona==='conductor'){
   check(/Paquetes|Viajes|Conductor|servicio/i.test(body),'Conductor: viajes disponible');
   const offers=await api('/v5-api/packages/offers',login.token);check(offers.status===200&&Array.isArray(offers.data?.offers),'Conductor: receptor de ofertas responde');
   check((offers.data?.offers||[]).every(o=>!o.expires_at||Number(o.expires_at)>Date.now()/1000),'Conductor: ofertas vigentes');
  }else{
   check(/Mis compras|Mi tienda|compras|Pedidos/i.test(body),a.persona+': compras disponible');
   const orders=await api(a.persona==='malik'?'/apituanichat/shop/orders/my-purchases':'/apituanichat/shop/orders/pending-shipments',login.token);check(orders.status===200,a.persona+': consulta de pedidos');
   const denied=await api('/v5-api/packages/offers',login.token);check([401,403].includes(denied.status)||(denied.status===200&&Array.isArray(denied.data?.offers)&&denied.data.offers.length===0),a.persona+': no recibe ofertas de conductor');
  }
  await snap(a.persona);
  if(p==='android'&&a.persona==='conductor'&&process.env.QA_PUSH==='true'){
   const pushCodes=[],pushResponses=[];page.on('console',m=>{const c=m.text().match(/messaging\/[a-z-]+|AbortError|NotAllowedError|SecurityError|push service not available|ServiceWorker script evaluation failed|Failed to register a ServiceWorker/gi);if(c)pushCodes.push(...c);});page.on('response',r=>{try{const u=new URL(r.url());if(u.pathname.includes('/device-tokens'))pushResponses.push({path:u.pathname,status:r.status()});}catch{}});
   execFileSync('adb',['shell','pm','grant','com.android.chrome','android.permission.POST_NOTIFICATIONS']);
   await ctx.grantPermissions(['notifications'],{origin:base});
   let notice;for(const f of page.frames()){const n=f.locator('aside[aria-label="Paquetes para entregar"]');if(await n.isVisible()){notice=n;break;}}
   check(!!notice,'Conductor: panel de paquetes disponible');
   const toggle=notice.getByRole('button',{name:/^Paquetes/});if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
   await notice.getByRole('button',{name:'Activar avisos de paquetes',exact:true}).click();
   try{try{await notice.getByText('Avisos del dispositivo registrados.',{exact:true}).waitFor({timeout:45000});}catch{console.log('Waiting for first push token before one UI retry');await notice.waitForFunction(()=>!!localStorage.getItem('pushDeviceToken'),null,{timeout:120000});await notice.getByText('Activar avisos de paquetes',{exact:true}).click();await notice.getByText('Avisos del dispositivo registrados.',{exact:true}).waitFor({timeout:30000});}}catch(e){let diag={pageClosed:page.isClosed()};try{Object.assign(diag,await notice.evaluate(async()=>({permission:Notification.permission,hasPushToken:!!localStorage.getItem('pushDeviceToken'),secure:isSecureContext,workers:await Promise.all((await navigator.serviceWorker.getRegistrations()).map(async r=>({scope:r.scope,active:r.active?.state,subscribed:!!await r.pushManager.getSubscription()})))})));}catch{}try{const gp=await ctx.newPage();await gp.goto('chrome://gcm-internals');await gp.waitForTimeout(1000);diag.gcm=await gp.evaluate(()=>({enabled:document.getElementById('gcm-enabled')?.textContent.trim()||null,registrationEvents:[...document.querySelectorAll('#registration-info tr')].map(r=>r.children[3]?.textContent.trim()).filter(Boolean)}));await gp.close();}catch{diag.gcm={unavailable:true};}diag.codes=[...new Set(pushCodes)];diag.responses=pushResponses;try{diag.chromePid=execFileSync('adb',['shell','pidof','com.android.chrome'],{encoding:'utf8'}).trim();}catch{diag.chromePid=null;}try{const logs=execFileSync('adb',['logcat','-d','-t','250','-s','AndroidRuntime:E','chromium:E'],{encoding:'utf8',maxBuffer:2*1024*1024}).split(a.email).join('[qa-email]').split(a.password).join('[qa-password]').replace(/eyJ[A-Za-z0-9._-]+|[A-Za-z0-9_-]{80,}/g,'[redacted]');fs.writeFileSync(out+'/chrome-errors.txt',logs);await device.screenshot({path:out+'/emulator-failure.png'});}catch{}fs.writeFileSync(out+'/push-diagnostic.json',JSON.stringify(diag,null,2));console.log('PUSH_DIAGNOSTIC '+JSON.stringify(diag));throw Error('Registro de notificaciones no completado; ver diagnostico');}
   check(true,'Conductor: notificaciones registradas');await snap('push-registered');
   for(const tab of ctx.pages())await tab.close();
   execFileSync('adb',['shell','input','keyevent','3']);
   console.log('READY_FOR_QA_PUSH: Tuanichat cerrado; enviar un unico aviso sintetico');
   let received=false;for(let i=0;i<100;i++){const d=execFileSync('adb',['shell','dumpsys','notification','--noredact'],{encoding:'utf8',maxBuffer:8*1024*1024});if(d.includes('Prueba QA')&&d.includes('Paquetes')){received=true;break;}await wait(2000);}
   check(received,'Android: aviso QA recibido con Tuanichat cerrado');
   execFileSync('adb',['shell','cmd','statusbar','expand-notifications']);await wait(1000);await device.screenshot({path:out+'/push-received.png'});
  }

 }
 fs.writeFileSync(out+'/scope.txt','Cuentas QA y navegadores de emulador/simulador. Solo lectura. No crea pedidos ni acepta entregas. No verifica push con app cerrada.');
}catch(e){console.error('QA FAILED: '+e.message);results.push({name:'suite',pass:false,error:e.message});try{if(page||sid)await snap('failure');}catch{}process.exitCode=1;
}finally{fs.writeFileSync(out+'/results.json',JSON.stringify({platform:p,slot:process.env.PHONE,tests:results},null,2));if(sid)try{await wd('DELETE','/session/'+sid);}catch{}if(browser)await browser.close();else if(ctx)await ctx.close();if(device)await device.close();}
