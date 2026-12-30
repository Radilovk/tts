const {chromium}=require('playwright'),fs=require('fs'),http=require('http'),path=require('path');
(async()=>{const srv=http.createServer((q,r)=>{try{r.end(fs.readFileSync(path.join(__dirname,path.basename(q.url))))}catch{r.statusCode=404;r.end()}}).listen(0);await new Promise(r=>srv.on('listening',r));
const b=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});const p=await b.newPage();p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto(`http://127.0.0.1:${srv.address().port}/ident.html`);console.log(await p.evaluate(()=>init()));
const [out,...ts]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});const list=ts[0]==='all'?Array.from({length:175},(_,i)=>i).filter(i=>i%ts[2]==ts[1]).map(i=>[i/25,String(i).padStart(4,'0')]):ts.map(t=>[+t,'t'+t]);
const t0=Date.now();for(const [t,n] of list)fs.writeFileSync(`${out}/${n}.jpg`,Buffer.from(await p.evaluate(t=>shot(t),t),'base64'));console.log('ms/frame',(Date.now()-t0)/list.length);await b.close();srv.close()})();
