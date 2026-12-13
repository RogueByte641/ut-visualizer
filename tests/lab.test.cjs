// Run with: node tests/lab.test.cjs (no dependencies).
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('index.html');
const slice=(a,b)=>{let i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i);return html.slice(i,j);};
const engine=new Function(slice('const $=id=>','function storageGet')+'\nlet state={side:-1};\n'+slice('function inside(p,poly)','const probeSpec')+'\n'+slice('function pointAt(ray,sp)','const esc=')+'\nreturn {state,trace,pointAt};')();
const fake={};new Function('self',read('js/lab-core.js'))(fake);const core=fake.UTLabCore;
let count=0;
for(const t of [.1875,.25,.3125,.375,.4375,.5,.5625,.625,.75])for(const angle of [68,69.5,72]){
 const l=core.ray(core.preset(t),'left',1.3,angle,4,1.109,engine),r=core.ray(core.preset(t),'right',1.3,angle,4,1.109,engine);
 assert(Math.abs(l.angle-150)<1e-6);assert(l.trace.segments.length>0);
 if(t<=.25)assert(Math.abs(l.trace.segments[0].end-t/Math.cos(angle*Math.PI/180))<1e-6);
 assert(Math.abs(l.trace.total-r.trace.total)<1e-6);assert.equal(engine.state.side,-1);count+=2;
}
const p=core.preset(.25),pixels=q=>[q[0]*200+2000,q[1]*200+300],photo=core.measured(p.outer.map(pixels),p.inner.map(pixels),1/200);
assert(Math.abs(core.frame(photo,'left').angle-150)<1e-6);
for(const side of ['left','right']){const marker=core.lopReference(p,side);assert(marker);assert.equal(marker.height,.125);assert(Math.abs(Math.hypot(marker.root[0]-marker.tip[0],marker.root[1]-marker.tip[1])-.125)<1e-9);}
assert.equal(core.lopReference(core.preset(.5),'left'),null);assert.equal(core.lopReference(photo,'left'),null);
assert.equal(core.lopCase.soundPathIn,1.109);assert.equal(core.lopCase.penetrationFraction,.5);
assert.throws(()=>core.measured(p.outer,p.inner,0));assert.throws(()=>core.entry(core.frame(p,'left'),20));
const r=core.ray(p,'left',1.3,69.5,4,1.109,engine),messages=[];
const handler=new Function('postMessage','let onmessage;'+read('js/wave-worker.js')+'\nreturn onmessage;')(m=>{if(m.type!=='progress')messages.push(m);});
handler({data:{poly:r.poly,origin:r.origin,angle:69.5,dx:.009,time:16}});
const d=messages.at(-1);assert.equal(d.type,'done',d.message);assert(d.max>0&&Number.isFinite(d.max));assert(d.receiver.every(Number.isFinite));assert(d.frames.every(f=>f.every(Number.isFinite)));assert(d.frames.length>1);assert.equal(d.surface.length,d.fw*d.fh);
for(const p of ['js/lab.js','js/vision-worker.js','sw.js'])new Function(read(p));
console.log('PASS:',count,'ray cases, synthetic calibrated contour, invalid inputs, wave worker and JS parsing.');
console.log({nx:d.nx,ny:d.ny,steps:d.steps,frames:d.frames.length,max:d.max});
