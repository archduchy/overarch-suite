// Minimal asar reader/writer (no dependencies). Usage:
//   node tools/asar.cjs extract <app.asar> <outDir>
//   node tools/asar.cjs pack <srcDir> <app.asar>
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const [,,cmd,a,b]=process.argv;
function readHeader(buf){const hs=buf.readUInt32LE(4);const sl=buf.readUInt32LE(12);return{h:JSON.parse(buf.toString('utf8',16,16+sl)),base:8+hs};}
function extract(file,out){const buf=fs.readFileSync(file);const{h,base}=readHeader(buf);const root=path.resolve(out);let n=0;
 (function walk(node,dir){for(const[name,e]of Object.entries(node.files)){const p=path.resolve(dir,name);if(!p.startsWith(root+path.sep))throw Error('unsafe path '+p);
  if(e.files){fs.mkdirSync(p,{recursive:true});walk(e,p);}else if(e.link)console.log('LINK',p,e.link);else if(e.unpacked)console.log('UNPACKED',p);else{const o=base+Number(e.offset);const d=buf.subarray(o,o+e.size);
   if(e.integrity&&crypto.createHash('sha256').update(d).digest('hex')!==e.integrity.hash)console.log('HASH MISMATCH',p);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(p,d);n++;}}})(h,root);
 console.log('extracted',n,'files');}
function pack(src,out){let off=0;const chunks=[];const BS=4194304;
 function walk(dir){const files={};for(const name of fs.readdirSync(dir).sort()){const p=path.join(dir,name);if(fs.statSync(p).isDirectory())files[name]={files:walk(p).files};else{const d=fs.readFileSync(p);const blocks=[];for(let i=0;i<d.length||i===0;i+=BS)blocks.push(crypto.createHash('sha256').update(d.subarray(i,i+BS)).digest('hex'));
   files[name]={size:d.length,integrity:{algorithm:'SHA256',hash:crypto.createHash('sha256').update(d).digest('hex'),blockSize:BS,blocks},offset:String(off)};off+=d.length;chunks.push(d);}}return{files};}
 const json=Buffer.from(JSON.stringify(walk(src)),'utf8');const pad=(4-json.length%4)%4;const payload=4+json.length+pad;const hd=Buffer.alloc(16);
 hd.writeUInt32LE(4,0);hd.writeUInt32LE(payload+4,4);hd.writeUInt32LE(payload,8);hd.writeUInt32LE(json.length,12);
 fs.writeFileSync(out,Buffer.concat([hd,json,Buffer.alloc(pad),...chunks]));console.log('packed',chunks.length,'files; header sha256',crypto.createHash('sha256').update(json).digest('hex'));}
if(cmd==='extract')extract(a,b);else if(cmd==='pack')pack(a,b);else console.log('extract|pack');
