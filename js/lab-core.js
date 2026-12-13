/* Experimental L/S geometry helpers; inches, y into metal. */
(function(root){
'use strict';
const add=(a,b)=>[a[0]+b[0],a[1]+b[1]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1]],mul=(a,k)=>[a[0]*k,a[1]*k],dot=(a,b)=>a[0]*b[0]+a[1]*b[1],cross=(a,b)=>a[0]*b[1]-a[1]*b[0],norm=a=>Math.hypot(...a),unit=a=>{let n=norm(a);if(n<1e-8)throw Error('Two face points coincide');return mul(a,1/n)};
function inside(p,poly){let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){let a=poly[i],b=poly[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;}return hit;}
function intersection(a,d,b,e){let den=cross(d,e);if(Math.abs(den)<1e-5)return mul(add(a,b),.5);return add(a,mul(d,cross(sub(b,a),e)/den));}
function fit(points){const c=mul(points.reduce(add,[0,0]),1/points.length);let xx=0,yy=0,xy=0;for(const p of points){const [x,y]=sub(p,c);xx+=x*x;yy+=y*y;xy+=x*y;}const a=.5*Math.atan2(2*xy,xx-yy);let d=[Math.cos(a),Math.sin(a)];if(dot(d,sub(points.at(-1),points[0]))<0)d=mul(d,-1);return {c,d};}
function validate(outer,inner){if(outer.length<4||inner.length<4||outer.length+inner.length>300)throw Error('Trace at least four points per contour (maximum 300 total).');if([...outer,...inner].some(p=>p.length!==2||!p.every(Number.isFinite)))throw Error('Invalid contour coordinates');const poly=[...outer,...inner.slice().reverse()];function orientation(a,b,c){return cross(sub(b,a),sub(c,a));}for(let i=0;i<poly.length;i++){let a=poly[i],b=poly[(i+1)%poly.length];if(norm(sub(a,b))<1e-7)throw Error('Duplicate adjacent contour point.');for(let j=i+2;j<poly.length;j++){if(i===0&&j===poly.length-1)continue;let c=poly[j],d=poly[(j+1)%poly.length];if(orientation(a,b,c)*orientation(a,b,d)<0&&orientation(c,d,a)*orientation(c,d,b)<0)throw Error('Contours cross; retrace the cross-section.');}}return poly;}
function measured(outer,inner,scale){if(!(scale>0))throw Error('Calibrate a known distance first.');const o=outer.map(p=>mul(p,scale)),i=inner.map(p=>mul(p,scale));validate(o,i);return {outer:o,inner:i,source:'Photo trace: visible boundaries only'};}
function preset(t){if(!(t>=.1875&&t<=.75))throw Error('Select a supported wall thickness.');const a=15*Math.PI/180,m=Math.tan(a),w=.25,h=.065,r=.03,L=5;
const outer=[[-L,L*m],[-w,w*m]];for(let j=1;j<20;j++){let x=-w+2*w*j/20;outer.push([x,Math.abs(x)*m-h*(1-(x/w)**2)]);}outer.push([w,w*m],[L,L*m]);
const inner=[[-L,L*m+t/Math.cos(a)],[-w,w*m+t/Math.cos(a)]];for(let j=1;j<12;j++){let x=-w+2*w*j/12;inner.push([x,Math.abs(x)*m+t/Math.cos(a)+r*(1-(x/w)**2)]);}inner.push([w,w*m+t/Math.cos(a)],[L,L*m+t/Math.cos(a)]);
return {outer,inner,source:'Illustrative preset: 150° corner, 0.50 in cap width, assumed reinforcement; not a measured average'};
}
function frame(profile,side){const o=profile.outer,i=profile.inner;validate(o,i);
const n=Math.max(2,Math.min(5,Math.floor(o.length*.12)));const left=fit(o.slice(0,n)),right=fit(o.slice(-n));const center=intersection(left.c,left.d,right.c,right.d);let x=side==='right'?mul(right.d,-1):left.d;let y=[-x[1],x[0]];const test=mul(i.reduce(add,[0,0]),1/i.length);const exterior=mul(o.reduce(add,[0,0]),1/o.length);if(dot(y,sub(test,exterior))<0)y=mul(y,-1);
const transform=p=>[dot(sub(p,center),x),dot(sub(p,center),y)];
const outer=o.map(transform),inner=i.map(transform);const poly=validate(outer,inner);const angle=180-Math.acos(Math.max(-1,Math.min(1,dot(left.d,right.d))))*180/Math.PI;
return {poly,outer,inner,angle,center,source:profile.source};}
function entry(f,offset){const x=-offset;let ys=[];for(let j=1;j<f.outer.length;j++){let a=f.outer[j-1],b=f.outer[j];if(x>=Math.min(a[0],b[0])-1e-9&&x<=Math.max(a[0],b[0])+1e-9&&Math.abs(b[0]-a[0])>1e-8)ys.push(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]));}if(!ys.length)throw Error('Probe is outside the photographed surface. Reduce offset or trace a longer profile.');const y=ys.reduce((a,b)=>Math.abs(a)<Math.abs(b)?a:b);if(Math.abs(y)>.025)throw Error('Probe index is not on the fitted flat scan face. Increase offset beyond the cap.');return [x,y];}
function ray(profile,side,offset,angle,legs,sp,engine){const f=frame(profile,side),origin=entry(f,offset);const g={P:[{p:f.poly,kind:'base',solid:true}],F:[],span:10000,maxT:1,bond:'bonded',scanT:1};const s=engine.state,prev=s.side;let trace;try{s.side=1;trace=engine.trace(g,angle,origin,legs,'geometry');}finally{s.side=prev;}return {...f,origin,trace,point:engine.pointAt(trace,sp)};}
// Field report: 50% penetration of a nominal 0.250-in wall.
// Marker is schematic: assumes root-connected, centered along the corner bisector.
// It is deliberately NOT inserted in the ray or wave solver boundaries.
const lopCase=Object.freeze({id:'LS-003',wallIn:.25,penetrationFraction:.5,soundPathIn:1.109,displayDepthIn:.112,displayLeg:2,afterRepairSoundPathIn:1.658});
function lopReference(profile,side){
 if(!profile.source.startsWith('Illustrative preset'))return null;
 const f=frame(profile,side),i=f.inner,o=f.outer;
 const wall=Math.abs(cross(sub(o[1],o[0]),sub(i[0],o[0])))/norm(sub(o[1],o[0]));
 if(Math.abs(wall-lopCase.wallIn)>1e-6)return null;
 const l=fit(i.slice(0,2)),r=fit(i.slice(-2));
 const rootPoint=intersection(l.c,l.d,r.c,r.d),direction=unit(rootPoint);
 const height=lopCase.wallIn*(1-lopCase.penetrationFraction);
 return {root:rootPoint,tip:sub(rootPoint,mul(direction,height)),height,assumption:'Nominal root-connected centered LOP along corner bisector; marker only'};
}
root.UTLabCore={inside,fit,preset,measured,frame,entry,ray,validate,lopCase,lopReference};
})(typeof self!=='undefined'?self:globalThis);
