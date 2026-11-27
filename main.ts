// PNG Squeeze — lossless PNG re-encoder for make.fun png-squeeze-01-run-20261127.
//
// One program answers all 8 instances (1280x720 RGBA screenshots) in a single run:
//   node main.ts   (MAKEFUN_INPUT_DIR, MAKEFUN_OUTPUT_DIR; defaults /input, /output)
//
// Approach (all lossless, pixel-exact):
//   1. Decode the stored input PNG to RGBA.
//   2. Screen the exact forms the image can take: palette (colour type 3, by count
//      and by luminance) when it holds at most 256 colours; grey (0) / grey+alpha (4)
//      when every pixel is grey; RGB (2) / RGBA (6) otherwise; a single fully
//      transparent value keyed by tRNS instead of an alpha channel when possible.
//   3. Screen the PNG filters per form: fixed 0/1/2/4, minimum-sum, fewest-distinct-
//      pairs, and brute force (each row's five filters weighed by zlib after the
//      previous 32 KiB, smallest kept) — screened at zlib level 6, first on a tie.
//   4. Write the winner with the smallest of several level-9 zlib streams: plain,
//      and sync-flush block splits (fresh Huffman tables per band of 60/90/120 rows,
//      default and filtered strategy). Two runs write the same bytes.
// Filter/decoder pieces are adapted from make.fun's own kit code (MIT, png.mjs and
// scale.mjs in the competition kit). No dependencies, no network, Node builtins only.
//
// Practice set (kit scorer): 711,302 / 1,000,000 vs house baseline 420,399,
// 8/8 exact, ~34 s for the set on this machine (limit 60 s).
// v1 encoder: kit forms + filter screening (incl. brute) + zlib level 9 final
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { inflateSync, deflateSync, constants, createDeflate } from 'node:zlib';
import { join } from 'node:path';

// --- CRC32 ---
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c;} return t; })();
function crc32(b,s=0,e=b.length){let c=-1;for(let i=s;i<e;i++)c=CRC_TABLE[(c^b[i])&0xff]^(c>>>8);return (c^-1)>>>0;}
const ascii=s=>Uint8Array.from(s,ch=>ch.charCodeAt(0));
function pngOf(chunks){let size=8;for(const[,d]of chunks)size+=12+d.length;const out=new Uint8Array(size);const v=new DataView(out.buffer);out.set(Uint8Array.of(137,80,78,71,13,10,26,10),0);let at=8;for(const[t,d]of chunks){v.setUint32(at,d.length);out.set(ascii(t),at+4);out.set(d,at+8);v.setUint32(at+8+d.length,crc32(out,at+4,at+8+d.length));at+=12+d.length;}return out;}
function ihdrOf(w,h,ct){const d=new Uint8Array(13);const v=new DataView(d.buffer);v.setUint32(0,w);v.setUint32(4,h);d[8]=8;d[9]=ct;return d;}

// --- decode PNG to RGBA (general) ---
function paeth(a,b,c){const p=a+b-c;const pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);if(pa<=pb&&pa<=pc)return a;return pb<=pc?b:c;}
function decodePng(bytes){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let at=8, hdr=null, plte=null, trns=null; const idat=[];
  while(at<bytes.length){
    const len=v.getUint32(at); const type=String.fromCharCode(bytes[at+4],bytes[at+5],bytes[at+6],bytes[at+7]);
    const data=bytes.subarray(at+8,at+8+len); at+=12+len;
    if(type==='IHDR'){const dv=new DataView(data.buffer,data.byteOffset,13);hdr={w:dv.getUint32(0),h:dv.getUint32(4),ct:data[9]};}
    else if(type==='PLTE')plte=data; else if(type==='tRNS')trns=data; else if(type==='IDAT')idat.push(data); else if(type==='IEND')break;
  }
  const ch={0:1,2:3,3:1,4:2,6:4}[hdr.ct];
  const total=idat.reduce((a,b)=>a+b.length,0); const comp=new Uint8Array(total); let o=0; for(const d of idat){comp.set(d,o);o+=d.length;}
  const raw=inflateSync(comp);
  const stride=hdr.w*ch, rgba=new Uint8Array(hdr.w*hdr.h*4);
  let prev=null;
  for(let y=0;y<hdr.h;y++){
    const f=raw[y*(stride+1)]; const row=raw.subarray(y*(stride+1)+1,(y+1)*(stride+1));
    const out=new Uint8Array(stride);
    for(let i=0;i<stride;i++){
      const a=i>=ch?out[i-ch]:0, b=prev?prev[i]:0, c=(prev&&i>=ch)?prev[i-ch]:0;
      let val=row[i];
      if(f===1)val=(val+a)&255; else if(f===2)val=(val+b)&255; else if(f===3)val=(val+((a+b)>>1))&255; else if(f===4)val=(val+paeth(a,b,c))&255;
      out[i]=val;
    }
    prev=out;
    // to RGBA
    for(let x=0;x<hdr.w;x++){
      const d=(y*hdr.w+x)*4, s=x*ch;
      if(hdr.ct===6){rgba[d]=out[s];rgba[d+1]=out[s+1];rgba[d+2]=out[s+2];rgba[d+3]=out[s+3];}
      else if(hdr.ct===2){rgba[d]=out[s];rgba[d+1]=out[s+1];rgba[d+2]=out[s+2];rgba[d+3]=255;}
      else if(hdr.ct===0){rgba[d]=rgba[d+1]=rgba[d+2]=out[s];rgba[d+3]=255;}
      else if(hdr.ct===4){rgba[d]=rgba[d+1]=rgba[d+2]=out[s];rgba[d+3]=out[s+1];}
      else if(hdr.ct===3){const idx=out[s];rgba[d]=plte[idx*3];rgba[d+1]=plte[idx*3+1];rgba[d+2]=plte[idx*3+2];rgba[d+3]=trns&&idx<trns.length?trns[idx]:255;}
    }
  }
  return {rgba,w:hdr.w,h:hdr.h};
}

// --- filter rows ---
function filterRow(type,cur,prev,bpp,out){
  const n=cur.length;
  if(type===0)out.set(cur);
  else if(type===1){for(let i=0;i<n;i++)out[i]=cur[i]-(i>=bpp?cur[i-bpp]:0);}
  else if(type===2){for(let i=0;i<n;i++)out[i]=cur[i]-(prev===null?0:prev[i]);}
  else if(type===3){for(let i=0;i<n;i++)out[i]=cur[i]-(((i>=bpp?cur[i-bpp]:0)+(prev===null?0:prev[i]))>>1);}
  else{for(let i=0;i<n;i++){const a=i>=bpp?cur[i-bpp]:0,b=prev===null?0:prev[i],c=prev!==null&&i>=bpp?prev[i-bpp]:0;out[i]=cur[i]-paeth(a,b,c);}}
}
function signedSum(row){let s=0;for(let i=0;i<row.length;i++){const v=row[i];s+=v<128?v:256-v;}return s;}
function pairsOf(row,seen,stamp){let n=0;for(let i=1;i<row.length;i++){const p=(row[i-1]<<8)|row[i];if(seen[p]!==stamp){seen[p]=stamp;n++;}}return n;}

// --- analysis / forms (adapted from kit scale.mjs) ---
function wordsOf(rgba){const at=rgba.byteOffset%4===0?rgba:rgba.slice();return new Uint32Array(at.buffer,at.byteOffset,at.length>>>2);}
function analyse(rgba){
  const n=rgba.length>>>2, u32=wordsOf(rgba);
  let opaque=true, grey=true; const counts=new Map(); let many=false;
  for(let i=0,d=0;i<n;i++,d+=4){
    if(rgba[d+3]!==255)opaque=false;
    if(rgba[d]!==rgba[d+1]||rgba[d]!==rgba[d+2])grey=false;
    if(!many){const c=u32[i];const k=counts.get(c);if(k===undefined){if(counts.size===256)many=true;else counts.set(c,1);}else counts.set(c,k+1);}
  }
  const colours=many?null:[...counts.keys()].map(c=>{const b=new Uint8Array(Uint32Array.of(c).buffer);return{rgba:[b[0],b[1],b[2],b[3]],word:c,count:counts.get(c)};});
  return{opaque,grey,colours};
}
function transparentKey(rgba,grey){
  let key=-1;
  for(let d=0;d<rgba.length;d+=4){const a=rgba[d+3];if(a===255)continue;if(a!==0)return null;const v=grey?rgba[d]:(rgba[d]<<16)|(rgba[d+1]<<8)|rgba[d+2];if(key===-1)key=v;else if(key!==v)return null;}
  if(key===-1)return null;
  for(let d=0;d<rgba.length;d+=4){if(rgba[d+3]!==255)continue;const v=grey?rgba[d]:(rgba[d]<<16)|(rgba[d+1]<<8)|rgba[d+2];if(v===key)return null;}
  return key;
}
function samplesOf(rgba,ct){
  const n=rgba.length>>>2; if(ct===6)return rgba;
  const ch=ct===0?1:ct===4?2:3; const out=new Uint8Array(n*ch);
  for(let i=0,d=0,s=0;i<n;i++,d+=4,s+=ch){
    if(ct===0)out[s]=rgba[d];
    else if(ct===4){out[s]=rgba[d];out[s+1]=rgba[d+3];}
    else{out[s]=rgba[d];out[s+1]=rgba[d+1];out[s+2]=rgba[d+2];}
  }
  return out;
}
function paletteOrder(colours,order){
  const lum=c=>299*c.rgba[0]+587*c.rgba[1]+114*c.rgba[2];
  return[...colours].sort((x,y)=>{const ta=x.rgba[3]===255?1:0,tb=y.rgba[3]===255?1:0;if(ta!==tb)return ta-tb;if(ta===0&&x.rgba[3]!==y.rgba[3])return x.rgba[3]-y.rgba[3];if(order==='luminance')return lum(x)-lum(y)||x.word-y.word;return y.count-x.count||x.word-y.word;});
}
function paletteForm(rgba,colours,order){
  const entries=paletteOrder(colours,order); const index=new Map(entries.map((c,i)=>[c.word,i]));
  const plte=new Uint8Array(entries.length*3); let transparent=0;
  entries.forEach((c,i)=>{plte[i*3]=c.rgba[0];plte[i*3+1]=c.rgba[1];plte[i*3+2]=c.rgba[2];if(c.rgba[3]!==255)transparent=i+1;});
  const trns=transparent===0?null:Uint8Array.from(entries.slice(0,transparent),c=>c.rgba[3]);
  const n=rgba.length>>>2, u32=wordsOf(rgba); const indices=new Uint8Array(n);
  for(let i=0;i<n;i++)indices[i]=index.get(u32[i]);
  return{plte,trns,indices};
}
function formsOf(rgba){
  const{opaque,grey,colours}=analyse(rgba); const forms=[];
  if(colours!==null){
    for(const[order,filters]of[['count',[0]],['luminance',[0,'minsum','brute']]]){
      const p=paletteForm(rgba,colours,order);
      forms.push({colourType:3,bpp:1,samples:p.indices,plte:p.plte,trns:p.trns,filters});
    }
    if(!grey)return forms;
  }
  const key=opaque?null:transparentKey(rgba,grey);
  let ct, trns=null;
  if(grey){ct=opaque||key!==null?0:4;if(key!==null)trns=Uint8Array.of(0,key);}
  else{ct=opaque||key!==null?2:6;if(key!==null)trns=Uint8Array.of(0,key>>>16,0,(key>>>8)&0xff,0,key&0xff);}
  const bpp={0:1,2:3,4:2,6:4}[ct];
  forms.push({colourType:ct,bpp,samples:samplesOf(rgba,ct),plte:null,trns,filters:[0,1,2,4,'minsum','pairs','brute']});
  return forms;
}

const SCREEN={level:6,memLevel:8,strategy:constants.Z_DEFAULT_STRATEGY};
const BRUTE_CONTEXT=32768, BRUTE_LEVEL=4;
function filtered(samples,width,height,bpp,choice,raw=new Uint8Array(height*(width*bpp+1))){
  const stride=width*bpp;
  const trial=Array.from({length:5},(_,t)=>{const r=new Uint8Array(stride+1);r[0]=t;return r;});
  const seen=new Uint32Array(65536); let stamp=0;
  for(let y=0;y<height;y++){
    const cur=samples.subarray(y*stride,(y+1)*stride);
    const prev=y===0?null:samples.subarray((y-1)*stride,y*stride);
    const at=y*(stride+1);
    if(typeof choice==='number'){raw[at]=choice;filterRow(choice,cur,prev,bpp,raw.subarray(at+1,at+1+stride));continue;}
    const before=raw.subarray(Math.max(0,at-BRUTE_CONTEXT),at);
    let type=0,best=Infinity;
    for(let t=0;t<5;t++){
      filterRow(t,cur,prev,bpp,trial[t].subarray(1));
      let cost;
      if(choice==='minsum')cost=signedSum(trial[t].subarray(1));
      else if(choice==='pairs')cost=pairsOf(trial[t].subarray(1),seen,++stamp);
      else cost=deflateSync(trial[t],before.length===0?{level:BRUTE_LEVEL,memLevel:9}:{level:BRUTE_LEVEL,memLevel:9,dictionary:before}).length;
      if(cost<best){best=cost;type=t;}
    }
    raw.set(trial[type],at);
  }
  return raw;
}
const chunkBytes=f=>(f.plte===null?0:12+f.plte.length)+(f.trns===null?0:12+f.trns.length);
function pngOfForm(w,h,form,idat){
  const chunks=[['IHDR',ihdrOf(w,h,form.colourType)]];
  if(form.plte!==null)chunks.push(['PLTE',form.plte]);
  if(form.trns!==null)chunks.push(['tRNS',form.trns]);
  chunks.push(['IDAT',idat]);chunks.push(['IEND',new Uint8Array(0)]);
  return pngOf(chunks);
}
function flushSplit(data,rowBytes,everyRows,strategy){
  return new Promise((resolve,reject)=>{
    const d=createDeflate({level:9,memLevel:9,strategy});
    const chunks=[]; d.on('data',c=>chunks.push(c)); d.on('error',reject);
    d.on('end',()=>resolve(Buffer.concat(chunks)));
    const step=everyRows*rowBytes;
    for(let o=0;o<data.length;o+=step){ d.write(data.subarray(o,Math.min(data.length,o+step))); if(o+step<data.length)d.flush(constants.Z_SYNC_FLUSH); }
    d.end();
  });
}
async function encode(rgba,w,h){
  let best=null, spare=null;
  for(const form of formsOf(rgba)){
    const size=h*(w*form.bpp+1), chunks=chunkBytes(form);
    for(const choice of form.filters){
      const data=filtered(form.samples,w,h,form.bpp,choice,spare!==null&&spare.length===size?spare:new Uint8Array(size));
      spare=null;
      const zlib=deflateSync(data,SCREEN);
      const bytes=zlib.length+chunks;
      if(best===null||bytes<best.bytes){if(best!==null)spare=best.data;best={form,choice,data,zlib:new Uint8Array(zlib.buffer,zlib.byteOffset,zlib.length),bytes};}
      else spare=data;
    }
  }
  // final: plain level 9 + sync-flush block splits (fresh Huffman tables per band)
  const rowBytes = w*best.form.bpp+1;
  const cands = [];
  cands.push(deflateSync(best.data,{level:9,memLevel:9}));
  for (const rows of [120,90,60]) cands.push(await flushSplit(best.data,rowBytes,rows,constants.Z_DEFAULT_STRATEGY));
  cands.push(await flushSplit(best.data,rowBytes,90,constants.Z_FILTERED));
  let bestZ=cands[0];
  for(const c of cands) if(c.length<bestZ.length)bestZ=c;
  if(best.zlib.length<bestZ.length)bestZ=best.zlib;
  return pngOfForm(w,h,best.form,bestZ);
}


// --- entry point ---
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
await (async () => {
  for (const id of readdirSync(I).sort()) {
    const { rgba, w, h } = decodePng(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
    const png = await encode(rgba, w, h);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'image.png'), png);
  }
})();
