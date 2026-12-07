import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const base='https://tuanichat.com', platform=process.env.QA_PLATFORM, out='evidence';
fs.mkdirSync(out,{recursive:true});
const results=[],accounts=JSON.parse(process.env.QA_ACCOUNTS||'[]');
let browser,context,page,session;
async function wd(method,path,body){
 const r=await fetch('http://127.0.0.1:4723'+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const j=await r.json();if(!r.ok||j.value?.error)throw Error('Safari automation failed: '+path.split('/').pop());return j.value;
}
async function evaluate(script,arg=null){
 if(platform==='android')return page.evaluate(new Function('arg',script),arg);
 return wd('POST','/session/'+session+'/execute/sync',{script:'var arg=arguments[0];'+script,args:[arg]});
}
async function navigate(url){
 if(platform==='android')await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
 else await wd('POST','/session/'+session+'/url',{url});
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function check(ok,name){results.push({name,pass:Boolean(ok)});console.log((ok?'PASS ':'FAIL ')+name);if(!ok)throw Error(name);}
async function snap(name){
 if(platform==='android')await page.screenshot({path:out+'/'+name+'.png'});
 else fs.writeFileSync(out+'/'+name+'.png',Buffer.from(await wd('GET','/session/'+session+'/screenshot'),'base64'));
}
async function api(path,token){
 const r=await fetch(base+path,{headers:{Authorization:'Bearer '+token}});let data;try{data=await r.json();}catch{data=null;}return {status:r.status,data};
}
try{
 if(accounts.length!==3)throw Error('Configure the three authorized QA accounts in QA_ACCOUNTS');
 if(platform==='android'){
  const {chromium}=await import('playwright');
  execFileSync('adb',['forward','tcp:9222','localabstract:chrome_devtools_remote']);
  browser=await chromium.connectOverCDP('http://127.0.0.1:9222',{timeout:60000});context=browser.contexts()[0];page=context.pages()[0]||await context.newPage();
 }else{
  const v=await wd('POST','/session',{capabilities:{alwaysMatch:{platformName:'iOS',browserName:'Safari','appium:automationName':'XCUITest','appium:udid':process.env.SIM_UDID,'appium:safariInitialUrl':base,'appium:newCommandTimeout':180}}});
  session=v.sessionId;if(!session)throw Error('Safari session was not created');
 }
 for(const account of accounts){
  const r=await fetch(base+'/apituanichat/login',{method:'POST',body:new URLSearchParams({email:account.email,password:account.password})});const login=await r.json();
  check(r.ok&&!!login.token&&!!login.user_id,account.persona+': autenticacion QA');
  const storage={token:login.token,userId:String(login.user_id),userEmail:account.email,rol:login.rol,userData:JSON.stringify({...login,id:login.user_id})};
  await navigate(base+'/?page=login');
  await evaluate('localStorage.clear();for(const [k,v] of Object.entries(arg))localStorage.setItem(k,v);',storage);
  await navigate(base+'/?page='+(account.persona==='conductor'?'ride':'compras'));
  await wait(5000);
  await evaluate("for(const b of document.querySelectorAll('button'))if(b.textContent.trim()==='Ya la tengo instalada')b.click();");
  await wait(1500);
  const body=await evaluate("const docs=[document];for(const f of document.querySelectorAll('iframe')){try{if(f.contentDocument)docs.push(f.contentDocument);}catch{}}return docs.map(d=>d.body?.innerText||'').join(' ');");
  check(body.length>80,account.persona+': interfaz movil cargada');
  check(await evaluate("return localStorage.getItem('userId')===arg;",String(login.user_id)),account.persona+': sesion conservada');
  if(account.persona==='conductor'){
   check(/Paquetes|Viajes|Conductor|servicio/i.test(body),'conductor: seccion de viajes disponible');
   const offers=await api('/v5-api/packages/offers',login.token);
   check(offers.status===200&&Array.isArray(offers.data?.offers),'conductor: receptor de ofertas responde');
   check((offers.data?.offers||[]).every(o=>!o.expires_at||Number(o.expires_at)>Date.now()/1000),'conductor: ofertas devueltas vigentes');
  }else{
   check(/Mis compras|Mi tienda|compras|Pedidos/i.test(body),account.persona+': compras disponible');
   const orders=await api(account.persona==='malik'?'/apituanichat/shop/orders/my-purchases':'/apituanichat/shop/orders/pending-shipments',login.token);
   check(orders.status===200,account.persona+': consulta de pedidos autorizada');
   const denied=await api('/v5-api/packages/offers',login.token);
   check([401,403].includes(denied.status),account.persona+': receptor de conductor restringido');
  }
  await snap(account.persona);
 }
 fs.writeFileSync(out+'/scope.txt','Navegadores de emulador/simulador y cuentas QA autorizadas. Consultas de solo lectura. No crea pedidos ni acepta entregas. No verifica recepcion push con app cerrada.');
}catch(e){
 console.error('QA FAILED: '+e.message);results.push({name:'suite',pass:false,error:e.message});try{if(page||session)await snap('failure');}catch{}process.exitCode=1;
}finally{
 fs.writeFileSync(out+'/results.json',JSON.stringify({platform,slot:process.env.PHONE,tests:results},null,2));
 if(session)try{await wd('DELETE','/session/'+session);}catch{}
 if(browser)await browser.close();
}
