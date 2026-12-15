// Runs one update with the operator's Gemini key and writes ../docs/data.json.
// Used by .github/workflows/update.yml. The key comes only from the GEMINI_API_KEY secret.
//   node server/update.mjs              -> regional assessment + think-tank reports
//   COUNTRY=폴란드 node server/update.mjs -> build that country's 국가참고자료
import {chromium} from 'playwright-core';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const dataPath=path.join(here,'..','docs','data.json');
const key=process.env.GEMINI_API_KEY;if(!key){console.error('GEMINI_API_KEY secret is missing');process.exit(1)}
const country=(process.env.COUNTRY||'').trim();
const batch=Math.max(0,parseInt(process.env.BATCH||'0',10)||0);
const cdir=path.join(here,'..','docs','countries'),idxPath=path.join(cdir,'index.json');
const cfg=fs.existsSync(path.join(here,'config.json'))?JSON.parse(fs.readFileSync(path.join(here,'config.json'),'utf8')):{};
const prev=fs.existsSync(dataPath)?JSON.parse(fs.readFileSync(dataPath,'utf8')):{};
// GitHub starts scheduled runs late, so the workflow runs hourly; update once per day on the first run after 06:00 KST (21:00 UTC)
if(process.env.SCHEDULED==='true'&&!country&&!batch){const slot=new Date();slot.setUTCHours(21,0,0,0);if(slot>new Date())slot.setUTCDate(slot.getUTCDate()-1);
  if(prev.lastRunAt&&Date.parse(prev.lastRunAt)>=slot.getTime()){console.log('already updated at',prev.lastRunAt,'(slot',slot.toISOString()+') - skipping');process.exit(0)}}
// ---- news: real article address, Korean title and a short Korean summary written only from the article text ----
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function decodeGN(u){
  const m=u.match(/news\.google\.com\/(?:rss\/)?(?:articles|read)\/([^?#/]+)/);if(!m)return u;const id=m[1];
  try{const b=Buffer.from(id.replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('latin1');const h=b.match(/https?:\/\/[\x21-\x7e]+/);if(h&&!b.includes('AU_yqL'))return h[0]}catch(e){}
  const pg=await fetch('https://news.google.com/rss/articles/'+id,{headers:{'user-agent':UA}});if(!pg.ok)throw new Error('gn page '+pg.status);const html=await pg.text();
  const sg=(html.match(/data-n-a-sg="([^"]+)"/)||[])[1],ts=(html.match(/data-n-a-ts="([^"]+)"/)||[])[1];if(!sg||!ts)throw new Error('gn params');
  const req=['Fbv4je',`["garturlreq",[["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],"X","X",1,[1,1,1],1,1,null,0,0,null,0],"${id}",${ts},"${sg}"]`];
  const r=await fetch('https://news.google.com/_/DotsSplashUi/data/batchexecute',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded;charset=UTF-8','user-agent':UA},body:'f.req='+encodeURIComponent(JSON.stringify([[req]]))});
  const t=await r.text();const part=JSON.parse(t.split('\n\n')[1]);const url=JSON.parse(part[0][2])[1];if(!/^https?:\/\//.test(url))throw new Error('gn decode');return url;
}
const ent=t=>t.replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCharCode(parseInt(n,16))).replace(/&[a-z]+;/g,' ');
async function articleText(u){
  const ac=new AbortController();const to=setTimeout(()=>ac.abort(),15000);
  try{const r=await fetch(u,{headers:{'user-agent':UA,'accept-language':'en-US,en;q=0.9,ko;q=0.8'},redirect:'follow',signal:ac.signal});if(!r.ok)return '';
    let h=(await r.text()).replace(/<(script|style|noscript|svg|nav|footer|header|aside|form)[\s\S]*?<\/\1>/gi,' ');
    const ps=[...h.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(m=>ent(m[1].replace(/<[^>]+>/g,'')).replace(/\s+/g,' ').trim()).filter(x=>x.length>60);
    return ps.join('\n').slice(0,4000)}catch(e){return ''}finally{clearTimeout(to)}
}
async function gem(prompt){
  for(let a=0;a<3;a++){
    const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},
      body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{responseMimeType:'application/json',temperature:0.2,thinkingConfig:{thinkingBudget:0}}})});
    const j=await r.json().catch(()=>({}));if(r.ok){const t=(j.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join('');return JSON.parse(t)}
    if(r.status===429||r.status>=500){await sleep(20000);continue}throw new Error('gemini '+r.status+' '+(j.error?.message||'').slice(0,200))}
  throw new Error('gemini busy');
}
async function enrichNews(data){
  const items=[];for(const [rid,r] of Object.entries(data.regions||{}))for(const n of r.news||[])if(!n.en)items.push(n);
  let dec=0,body=0;
  for(const n of items){
    if(/news\.google\.com/.test(n.url||'')){try{n.url=await decodeGN(n.url);dec++}catch(e){console.log('decode fail',e.message)}await sleep(400)}
    n._text=/news\.google\.com/.test(n.url||'')||!n.url?'':await articleText(n.url);if(n._text.length>300)body++;
  }
  console.log('news',items.length,'decoded',dec,'with text',body);
  for(let i=0;i<items.length;i+=12){const batch=items.slice(i,i+12);
    const prompt=`다음 뉴스 기사들 각각에 대해 한국어 제목과 한국어 요약을 만드세요.
규칙:
- ko: 원제목의 자연스러운 한국어 번역(이미 한국어면 그대로).
- sum: 아래 '본문'에 적힌 내용만으로 2~3문장 한국어 요약. 본문에 없는 내용은 절대 추가하지 마세요. 수치·날짜·주체는 본문 그대로. 본문이 없거나 기사 내용이 아니면(로그인·구독 안내 등) sum은 빈 문자열.
- 문체: '~했다', '~밝혔다' 같은 기사체.
JSON으로만 답하세요: {"items":[{"n":번호,"ko":"","sum":""}]}

${batch.map((n,k)=>`### ${k}\n제목: ${n.title}\n매체: ${n.source} (${n.date||''})\n본문: ${n._text||'(없음)'}`).join('\n\n')}`;
    try{const o=await gem(prompt);for(const x of o.items||[]){const n=batch[+x.n];if(!n)continue;if(x.ko)n.ko=String(x.ko).slice(0,200);n.sum=n._text.length>300?String(x.sum||'').slice(0,500):''}}
    catch(e){console.log('summary batch failed:',e.message)}
  }
  for(const n of items){delete n._text;n.en=1}
}

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome'});
const page=await browser.newPage();
await page.addInitScript(()=>{window.__iaServer=true}); // stop the app's own auto-update on open, which raced this script
page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log('[page]',m.text().slice(0,300))});
await page.goto(pathToFileURL(path.join(here,'admin.html')).href);
await page.evaluate(({key,cfg,prev})=>{const ia=window.__ia;Object.assign(ia.st.settings,{key,auto:false,notify:false},cfg.settings||{});Object.assign(ia.st.data,prev,{usage:undefined,lastError:null})},{key,cfg,prev});
// Real article candidates from Google News RSS (trusted outlets only), so every news link in the app is a real article.
const dec=t=>t.replace(/<!\[CDATA\[|\]\]>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").trim();
function parseRss(xml){
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m=>{const g=re=>(m[1].match(re)||[])[1]||'';
    const src=m[1].match(/<source url="([^"]*)">([\s\S]*?)<\/source>/)||[];const source=dec(src[2]||'');
    let title=dec(g(/<title>([\s\S]*?)<\/title>/));if(source&&title.endsWith(' - '+source))title=title.slice(0,-(source.length+3));
    const d=new Date(dec(g(/<pubDate>([\s\S]*?)<\/pubDate>/)));let domain='';try{domain=new URL(src[1]).hostname.replace(/^www\./,'')}catch(e){}
    return {title,url:dec(g(/<link>([\s\S]*?)<\/link>/)),source,domain,date:isNaN(d)?'':d.toISOString().slice(0,10)}}).filter(a=>a.title&&a.url&&a.domain);
}
let ok;
if(!country&&!batch){
  const regs=await page.evaluate(()=>window.__ia.REGIONS.map(r=>({id:r.id,url:window.__ia.gnews(r)})));const feeds={};
  for(const r of regs){try{const res=await fetch(r.url,{headers:{'user-agent':'Mozilla/5.0 (ia-updater)'}});feeds[r.id]=res.ok?parseRss(await res.text()).slice(0,15):[]}catch(e){feeds[r.id]=[]}console.log('rss',r.id,feeds[r.id].length)}
  await page.evaluate(f=>{window.__iaFeeds=f},feeds);
}
// 국가참고자료 live in docs/countries/<ISO2>.json (+ index.json), not in data.json, so the app stays light
fs.mkdirSync(cdir,{recursive:true});
const index=fs.existsSync(idxPath)?JSON.parse(fs.readFileSync(idxPath,'utf8')):{};
// grounding citations are Google redirect links that expire; store the real page address instead
async function resolveSources(map){for(const x of Object.values(map||{})){if(!/vertexaisearch\.cloud\.google\.com/.test(x.url||''))continue;
  try{const r=await fetch(x.url,{redirect:'manual',headers:{'user-agent':UA}});const loc=r.headers.get('location');if(loc&&/^https?:\/\//.test(loc))x.url=loc}catch(e){}}}
function saveCountry(r){fs.writeFileSync(path.join(cdir,r.c+'.json'),JSON.stringify(r));index[r.c]={c:r.c,ko:r.ko,en:r.en,createdAt:r.createdAt,off:!!r.off?.list?.length,n:filled(r)};
  fs.writeFileSync(idxPath,JSON.stringify(index));console.log('saved country',r.c,r.ko,'filled',index[r.c].n,'blanked',r.dropped,'officials',r.off?.list?.length||0)}
let migrated=false;if(prev.countries&&Object.keys(prev.countries).length){for(const r of Object.values(prev.countries))if(!index[r.c]||index[r.c].createdAt<r.createdAt)saveCountry(r);migrated=true}
// World Bank refuses the headless page's file:// origin (CORS), so fetch it here and hand it over
const WBI={pop:'SP.POP.TOTL',area:'AG.SRF.TOTL.K2',gdp:'NY.GDP.MKTP.CD',gdppc:'NY.GDP.PCAP.CD',mil:'MS.MIL.XPND.CD',milgdp:'MS.MIL.XPND.GD.ZS',troops:'MS.MIL.TOTL.P1'};
async function wbNode(c){const out={};await Promise.all(Object.entries(WBI).map(async([k,id])=>{try{const r=await fetch(`https://api.worldbank.org/v2/country/${c}/indicator/${id}?format=json&mrnev=1`);if(!r.ok)return;
  const v=(await r.json())?.[1]?.[0];if(v&&v.value!=null)out[k]={v:+v.value,y:v.date,url:`https://data.worldbank.org/indicator/${id}?locations=${c}`}}catch(e){}}));return out}
// how many items actually got filled (shown in the log, kept in index.json so thin results get rebuilt)
const filled=r=>{let n=0;JSON.stringify(r.sec||{},(k,v)=>{if(k==='t'&&String(v||'').trim())n++;return v});return n};
async function buildOne(c){
  const wb=await wbNode(c);console.log('worldbank',c,Object.keys(wb).length+'/7');
  await page.evaluate(([c,wb])=>{(window.__iaWB=window.__iaWB||{})[c]=wb},[c,wb]);
  return page.evaluate(async c=>{const ia=window.__ia,co=ia.findCountry(c);if(!co)return {err:'unknown country: '+c};ia.st.data.countries={};
    await ia.buildRef(co);const r=ia.st.data.countries?.[co.c];return r?{r}:{err:document.querySelector('#refMsg').textContent}},c);
}
// major countries (Jay 12-11: only these, in this order)
const PRIORITY='US JP CN RU KP TW PL UA GB FR DE AU CA IN ID PH VN TH MY SG TR SA AE QA EG IL IR IQ NO SE FI RO CZ NL IT ES NZ MN KZ UZ BR MX CL PE CO ZA NG KE ET PK BD'.split(' ');
if(batch){
  const known=new Set(await page.evaluate(()=>window.__ia.COUNTRIES.map(x=>x.c)));
  const major=await page.evaluate(()=>window.__ia.ACTIVE||window.__ia.MAJOR||null);
  const all=(major||PRIORITY).filter(c=>known.has(c)); // Jay 12-11: 51 major countries only (list kept in the app as MAJOR)
  const age=c=>index[c]?Date.parse(index[c].createdAt):0,rank=c=>{const i=PRIORITY.indexOf(c);return i<0?999:i};
  const STALE=90*864e5;
  const thin=c=>index[c]&&!(index[c].n>=15); // older files without a count, or mostly blank ones, are built again
  const todo=all.filter(c=>!index[c]||thin(c)||Date.now()-age(c)>STALE).sort((a,b)=>(!!index[a]-!!index[b])||rank(a)-rank(b)||age(a)-age(b)).slice(0,batch);
  console.log('batch',todo.join(' '),'| done',Object.keys(index).length,'/',all.length);let n=0,fails=0;
  for(const c of todo){const t0=Date.now();const o=await buildOne(c);if(o.r){await resolveSources(o.r.sources);await resolveSources(o.r.off?.sources);saveCountry(o.r);n++}else{fails++;console.log('country failed',c,o.err);if(/한도|limit|quota|API key|credit|billing|PERMISSION/i.test(o.err||''))break}
    console.log(c,Math.round((Date.now()-t0)/1000)+'s')}
  ok=n>0||!todo.length?true:'no country built ('+fails+' failed)';
}else if(country){
  const o=await buildOne(country);if(o.r){await resolveSources(o.r.sources);await resolveSources(o.r.off?.sources);saveCountry(o.r);ok=true}else ok=o.err;
}else{
  ok=await page.evaluate(async()=>{const ia=window.__ia,b=ia.st.data.lastRunAt;await ia.runAll();return ia.st.data.lastRunAt!==b?true:(ia.st.data.lastError||'nothing updated')});
}
const data=await page.evaluate(()=>{const {usage,_got,countries,...d}=window.__ia.st.data;return d});
await browser.close();
if(ok!==true){console.error('update failed:',ok);process.exit(1)}
if(!country&&!batch){try{await enrichNews(data)}catch(e){console.log('news enrich skipped:',e.message)}}
if(!country&&!batch||migrated){fs.writeFileSync(dataPath,JSON.stringify(country||batch?{...prev,countries:undefined}:data));console.log('wrote',dataPath,'regions',Object.keys(data.regions||{}).length,'at',data.lastRunAt)}

