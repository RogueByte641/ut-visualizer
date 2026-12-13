/* Educational 2D isotropic P-SV elastic velocity/stress FDTD, in inches/us.
   Approximate stair-step free boundaries; normalized force/receiver, no wedge model.
   Independent worker; no external dependencies. */
'use strict';
function inside(x,y,p){let hit=false;for(let i=0,j=p.length-1;i<p.length;j=i++){let a=p[i],b=p[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])hit=!hit;}return hit;}
function run(m){
 const poly=m.poly, origin=m.origin, a=m.angle*Math.PI/180, f=2.25, cp=.232, cs=.128;
 const dx=m.dx===.006?.006:.009, dt=.38*dx/cp, time=Math.max(4,Math.min(40,Number(m.time)||20)), steps=Math.ceil(time/dt);
 const reach=Math.min(5,Math.max(1.5,time*cs/2+.5)), bounds=[Math.min(origin[0]-.65,-.8),Math.max(origin[0]+reach,1.2),Math.min(-.35,...poly.map(p=>p[1])),Math.max(.8,...poly.filter(p=>Math.abs(p[0]-origin[0])<reach+1).map(p=>p[1]))];
 let [x0,x1,y0,y1]=bounds; y0=Math.max(y0,-1.6);y1=Math.min(y1,2.4);
 const nx=Math.ceil((x1-x0)/dx)+1,ny=Math.ceil((y1-y0)/dx)+1,N=nx*ny;
 if(N>320000||N*steps>600000000)throw Error('Domain exceeds mobile safety limit. Reduce duration or use coarse resolution.');
 const mask=new Uint8Array(N),mx=new Uint8Array(N),my=new Uint8Array(N),ms=new Uint8Array(N);
 const vx=new Float32Array(N),vy=new Float32Array(N),xx=new Float32Array(N),yy=new Float32Array(N),xy=new Float32Array(N),damp=new Float32Array(N);
 const mu=cs*cs,lambda=cp*cp-2*mu,k=dt/dx;
 for(let j=1;j<ny-1;j++)for(let i=1;i<nx-1;i++){let q=j*nx+i;mask[q]=inside(x0+i*dx,y0+j*dx,poly)?1:0;let e=Math.min(i,nx-1-i,j,ny-1-j);damp[q]=e<15?Math.exp(-.055*((15-e)/15)**2):1;}
 let solidCells=0;for(const cell of mask)solidCells+=cell;
 for(let j=1;j<ny-1;j++)for(let i=1;i<nx-1;i++){let q=j*nx+i;mx[q]=mask[q]||mask[q+1];my[q]=mask[q]||mask[q+nx];ms[q]=mask[q]&&mask[q+1]&&mask[q+nx]&&mask[q+nx+1];}
 // Phased tangential/normal body forces inside the entry face. Aperture is a
 // nominal in-steel effective 2D width, not a modeled physical wedge.
 const sources=[], aperture=.625, nsrc=Math.min(65,Math.floor(aperture/dx)), mid=(nsrc-1)/2;
 for(let z=0;z<nsrc;z++){let s=(z-mid)*aperture/nsrc, x=origin[0]+s, j=Math.round((origin[1]+2*dx-y0)/dx),i=Math.round((x-x0)/dx);if(i<2||i>=nx-2||j<2||j>=ny-2)continue;let q=j*nx+i;if(!mask[q])continue;let w=.5+.5*Math.cos(2*Math.PI*s/aperture);sources.push({q,s,w});}
 if(sources.length<4)throw Error('Aperture is outside the modeled scan face. Increase index offset.');
 const delay0=aperture*Math.abs(Math.sin(a))/(2*cs), pulseCenter=1.5/f, receiver=new Float32Array(steps),times=new Float32Array(steps), frames=[];
 const interval=Math.max(1,Math.ceil(steps/45)),stride=Math.max(1,Math.ceil(Math.max(nx,ny)/480)),fw=Math.ceil(nx/stride),fh=Math.ceil(ny/stride);
 let max=0;
 for(let t=0;t<steps;t++){
  for(let j=1;j<ny-1;j++){let q=j*nx+1,end=q+nx-2;for(;q<end;q++){
   if(mx[q])vx[q]=(vx[q]+k*(xx[q+1]-xx[q]+xy[q]-xy[q-nx]))*damp[q];
   if(my[q])vy[q]=(vy[q]+k*(yy[q+nx]-yy[q]+xy[q]-xy[q-1]))*damp[q];
  }}
  let now=t*dt;
  for(const s of sources){let u=Math.PI*f*(now-pulseCenter-delay0-s.s*Math.sin(a)/cs),p=(1-2*u*u)*Math.exp(-u*u)*s.w*.002;vx[s.q]+=p*Math.cos(a);vy[s.q]-=p*Math.sin(a);}
  for(let j=1;j<ny-1;j++){let q=j*nx+1,end=q+nx-2;for(;q<end;q++){
   if(mask[q]){let ex=vx[q]-vx[q-1],ey=vy[q]-vy[q-nx];xx[q]=(xx[q]+k*((lambda+2*mu)*ex+lambda*ey))*damp[q];yy[q]=(yy[q]+k*(lambda*ex+(lambda+2*mu)*ey))*damp[q];}
   if(ms[q])xy[q]=(xy[q]+k*mu*(vx[q+nx]-vx[q]+vy[q+1]-vy[q]))*damp[q];
  }}
  let rec=0,weights=0;for(const s of sources){rec+=(vx[s.q]*Math.cos(a)-vy[s.q]*Math.sin(a))*s.w;weights+=s.w;}receiver[t]=rec/weights;times[t]=now;
  if(!Number.isFinite(receiver[t])||Math.abs(receiver[t])>1e4)throw Error('Numerical instability detected; simulation stopped.');
  if(t%interval===0||t===steps-1){let frame=new Float32Array(fw*fh);for(let j=0;j<fh;j++)for(let i=0;i<fw;i++){let q=Math.min(ny-1,j*stride)*nx+Math.min(nx-1,i*stride),v=mask[q]?Math.hypot(vx[q],vy[q]):0;frame[j*fw+i]=v;max=Math.max(max,v);}frames.push(frame);postMessage({type:'progress',percent:Math.round(100*(t+1)/steps)});}
 }
 const surface=new Uint8Array(fw*fh);for(let j=0;j<fh;j++)for(let i=0;i<fw;i++)surface[j*fw+i]=mask[Math.min(ny-1,j*stride)*nx+Math.min(nx-1,i*stride)];
 postMessage({type:'done',frames,fw,fh,surface,max,receiver,times,dt,dx,nx,ny,solidCells,steps,interval,pulseCenter,delay0,bounds:[x0,x0+nx*dx,y0,y0+ny*dx]},[...frames.map(f=>f.buffer),surface.buffer,receiver.buffer,times.buffer]);
}
onmessage=e=>{try{run(e.data)}catch(err){postMessage({type:'error',message:String(err.message||err)})}};
