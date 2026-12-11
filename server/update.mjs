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
const cfg=fs.existsSync(path.join(here,'config.json'))?JSON.parse(fs.readFileSync(path.join(here,'config.json'),'utf8')):{};
const prev=fs.existsSync(dataPath)?JSON.parse(fs.readFileSync(dataPath,'utf8')):{};
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome'});
const page=await browser.newPage();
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
if(!country){
  const regs=await page.evaluate(()=>window.__ia.REGIONS.map(r=>({id:r.id,url:window.__ia.gnews(r)})));const feeds={};
  for(const r of regs){try{const res=await fetch(r.url,{headers:{'user-agent':'Mozilla/5.0 (ia-updater)'}});feeds[r.id]=res.ok?parseRss(await res.text()).slice(0,15):[]}catch(e){feeds[r.id]=[]}console.log('rss',r.id,feeds[r.id].length)}
  await page.evaluate(f=>{window.__iaFeeds=f},feeds);
}
if(country){
  ok=await page.evaluate(async c=>{const ia=window.__ia,co=ia.findCountry(c);if(!co)return 'unknown country: '+c;const before=ia.st.data.countries?.[co.c]?.createdAt;await ia.buildRef(co);const r=ia.st.data.countries?.[co.c];return r&&r.createdAt!==before?true:document.querySelector('#refMsg').textContent},country);
}else{
  ok=await page.evaluate(async()=>{const ia=window.__ia,b=ia.st.data.lastRunAt;await ia.runAll();return ia.st.data.lastRunAt!==b?true:(ia.st.data.lastError||'nothing updated')});
}
const data=await page.evaluate(()=>{const {usage,_got,...d}=window.__ia.st.data;return d});
await browser.close();
if(ok!==true){console.error('update failed:',ok);process.exit(1)}
fs.writeFileSync(dataPath,JSON.stringify(data));
console.log('wrote',dataPath,country?'country '+country:'regions '+Object.keys(data.regions||{}).length,'at',data.lastRunAt);
