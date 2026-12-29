// Split the two bundles into their original source files for reading: node tools/split.cjs <appDir> <outDir>
const fs=require('fs'),path=require('path');const[,,app,out]=process.argv;
const assets=path.join(app,'out/renderer/assets');const js=fs.readdirSync(assets).find(f=>/^index-.*\.js$/.test(f));
for(const[tag,file]of[['main',path.join(app,'out/main/index.js')],['renderer',path.join(assets,js)]]){
 const L=fs.readFileSync(file,'utf8').split('\n');let cur=null,start=0;const flush=e=>{if(cur&&cur.startsWith('src/')){const n=path.join(out,tag,cur.replace(/\//g,'__')+'.js');fs.mkdirSync(path.dirname(n),{recursive:true});
  fs.writeFileSync(n,L.slice(start,e).map((l,i)=>String(start+i+1)+'\t'+(l.length>400?l.slice(0,400)+'…':l)).join('\n'));}};
 L.forEach((l,i)=>{const m=/^\/\/ (src\/\S+\.ts|node_modules\/\S+|\\0\S+)$/.exec(l);if(m){flush(i);cur=m[1];start=i;}});flush(L.length);}
