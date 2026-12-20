/* 3D animace pro slide „Auto pojistíme. A příjem?“ (fp.html, skupina au).
   Načítá se líně až při zobrazení slidu. Styl: tmavé objemy, bílé hrany/obrysy, oranžový oheň, červené srdce.
   mount(el, "car"|"person"|"alloc", "pre"|"play"|"post") → {renderAt(t), start(), dispose()}
   Vše je deterministické podle času t (s) – test i appka kreslí stejný snímek pro stejné t. */
import * as THREE from "./vendor/three-0.158/three.module.min.js";
import { LineSegments2 } from "./vendor/three-0.158/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "./vendor/three-0.158/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "./vendor/three-0.158/lines/LineMaterial.js";
import { Line2 } from "./vendor/three-0.158/lines/Line2.js";
import { LineGeometry } from "./vendor/three-0.158/lines/LineGeometry.js";

const C={bg:0x202020,body:0x2e2e2e,dark:0x1b1b1b,tire:0x141414,edge:0xefefef,orange:0xF37520,red:0xe5383b,glass:0x121a23,leaf:0x26332b,trunk:0x2b2622};
const DEG=Math.PI/180;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const sstep=(a,b,t)=>{const x=clamp((t-a)/(b-a),0,1);return x*x*(3-2*x)};
const eio=u=>u<.5?4*u*u*u:1-Math.pow(-2*u+2,3)/2;
const lerp=(a,b,u)=>a+(b-a)*u;
/* deterministický šum */
const hash=n=>{const s=Math.sin(n*127.1)*43758.5453;return s-Math.floor(s)};
const noise=x=>{const i=Math.floor(x),f=x-i,u=f*f*(3-2*f);return lerp(hash(i),hash(i+1),u)*2-1};

/* ---------- společné ---------- */
function softTex(){const c=document.createElement("canvas");c.width=c.height=64;const g=c.getContext("2d"),r=g.createRadialGradient(32,32,0,32,32,32);
  r.addColorStop(0,"rgba(255,255,255,1)");r.addColorStop(.45,"rgba(255,255,255,.55)");r.addColorStop(1,"rgba(255,255,255,0)");g.fillStyle=r;g.fillRect(0,0,64,64);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t}
function base(el,camPos,camLook,fov){
  const canvas=document.createElement("canvas");canvas.style.cssText="position:absolute;inset:0;width:100%;height:100%;display:block";
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:"high-performance"});
  renderer.setClearColor(C.bg,1);renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.2;
  const scene=new THREE.Scene();scene.background=new THREE.Color(C.bg);scene.fog=new THREE.Fog(C.bg,9,22);
  const W=el.clientWidth||660,H=el.clientHeight||380;
  const camera=new THREE.PerspectiveCamera(fov,W/H,.1,80);camera.position.copy(camPos);camera.lookAt(camLook);
  scene.add(new THREE.HemisphereLight(0xe6ecf5,0x141414,1.5));
  const key=new THREE.DirectionalLight(0xffffff,2.4);key.position.set(-4,8,6);key.castShadow=true;key.shadow.mapSize.set(1024,1024);
  key.shadow.camera.left=-7;key.shadow.camera.right=7;key.shadow.camera.top=7;key.shadow.camera.bottom=-7;key.shadow.camera.near=1;key.shadow.camera.far=25;key.shadow.bias=-.0006;key.shadow.radius=4;scene.add(key);
  const rim=new THREE.DirectionalLight(0xbfd0ff,.55);rim.position.set(5,4,-6);scene.add(rim);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(60,40),new THREE.ShadowMaterial({opacity:.45}));ground.rotation.x=-Math.PI/2;ground.receiveShadow=true;scene.add(ground);
  const lineMats=[];
  const LM=(color,w,opacity)=>{const m=new LineMaterial({color,linewidth:w||2.2,transparent:true,opacity:opacity==null?.95:opacity,depthTest:true});m.userData.w=w||2.2;lineMats.push(m);return m};
  return {canvas,renderer,scene,camera,LM,lineMats,el,W,H}}
/* hrany jako tlusté čáry (bílé obrysy) */
function edges(B,geo,thr,mat){const e=new THREE.EdgesGeometry(geo,thr==null?25:thr);const g=new LineSegmentsGeometry().fromEdgesGeometry(e);const l=new LineSegments2(g,mat||B.LM(C.edge,2.2));l.userData.src=e;return l}
function solid(color,o){return new THREE.MeshStandardMaterial(Object.assign({color,roughness:.78,metalness:.12,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1},o||{}))}
function withEdges(B,geo,mat,thr,lmat){const g=new THREE.Group(),m=new THREE.Mesh(geo,mat);m.castShadow=true;m.receiveShadow=true;g.add(m);g.add(edges(B,geo,thr,lmat));g.userData.mesh=m;return g}
/* obrys „inverted hull“ – pro hladké tvary (postava, kola vozíku) */
function hull(geo,t){const h=geo.clone();h.computeVertexNormals();const p=h.attributes.position,n=h.attributes.normal;for(let i=0;i<p.count;i++)p.setXYZ(i,p.getX(i)+n.getX(i)*t,p.getY(i)+n.getY(i)*t,p.getZ(i)+n.getZ(i)*t);return h}
function outlined(geo,mat,t,omat){const g=new THREE.Group(),m=new THREE.Mesh(geo,mat);m.castShadow=true;g.add(m);const o=new THREE.Mesh(hull(geo,t||.013),omat);g.add(o);return g}
function finish(B,api){
  let raf=0,dead=false,t0=0,lastW=0,lastH=0;
  B.el.appendChild(B.canvas);
  const resize=()=>{const r=B.el.getBoundingClientRect();const dpr=Math.min(window.devicePixelRatio||1,2);
    const w=Math.max(2,Math.round(r.width*dpr)),h=Math.max(2,Math.round(r.height*dpr));
    if(w!==lastW||h!==lastH){lastW=w;lastH=h;B.renderer.setSize(w,h,false);B.camera.aspect=w/h;B.camera.updateProjectionMatrix();
      const k=w/(B.el.clientWidth||660);/* tloušťka hran ve „slidových“ pixelech */B.lineMats.forEach(m=>{m.resolution.set(w,h);m.linewidth=m.userData.w*k})}};
  const dispose=()=>{if(dead)return;dead=true;cancelAnimationFrame(raf);
    B.scene.traverse(o=>{if(o.geometry)o.geometry.dispose();const m=o.material;(Array.isArray(m)?m:m?[m]:[]).forEach(x=>{if(x.map)x.map.dispose();x.dispose()})});
    B.renderer.dispose();try{B.renderer.forceContextLoss()}catch(e){}B.canvas.remove()};
  const renderAt=t=>{resize();api.update(t);B.renderer.render(B.scene,B.camera)};
  const start=(offset)=>{t0=performance.now();const loop=now=>{if(dead)return;if(!B.el.isConnected||B.el.closest(".leave")){dispose();return}
      renderAt((now-t0)/1000+(offset||0));raf=requestAnimationFrame(loop)};raf=requestAnimationFrame(loop)};
  return {renderAt,start,dispose,end:api.end}}

/* ================================ AUTO ================================ */
const BODY="M308 246H318A27 27 0 0 1 372 246H473A27 27 0 0 1 527 246H540Q552 246 552 234V222Q552 212 542 209L512 200Q500 198 492 197H336Q330 198 318 200Q302 202 300 214V236Q300 246 308 246Z";
const CABIN="M338 199L368 168Q378 160 392 160H446Q456 160 462 166L492 199Z";
const SX=.0175,SY=.0135,X=x=>(x-426)*SX,Y=y=>(270-y)*SY;
function shapeFromPath(d){const s=new THREE.Shape();const tok=d.match(/[A-Za-z]|-?\d*\.?\d+/g);let i=0,cx=0,cy=0,cmd="";
  const n=()=>+tok[i++];
  while(i<tok.length){if(/[A-Za-z]/.test(tok[i]))cmd=tok[i++];
    if(cmd==="M"){cx=n();cy=n();s.moveTo(X(cx),Y(cy))}
    else if(cmd==="H"){cx=n();s.lineTo(X(cx),Y(cy))}
    else if(cmd==="V"){cy=n();s.lineTo(X(cx),Y(cy))}
    else if(cmd==="L"){cx=n();cy=n();s.lineTo(X(cx),Y(cy))}
    else if(cmd==="Q"){const qx=n(),qy=n();cx=n();cy=n();s.quadraticCurveTo(X(qx),Y(qy),X(cx),Y(cy))}
    else if(cmd==="A"){const r=n();n();n();n();n();const ex=n(),ey=n();const mx=(cx+ex)/2;s.absellipse(X(mx),Y(cy),r*SX,r*SY,Math.PI,0,true,0);cx=ex;cy=ey}
    else if(cmd==="Z"){i++}else i++}
  return s}
function quad(p1,p2,z1,z2,mat,lift){const g=new THREE.BufferGeometry();const a=[p1[0],p1[1],z1,p2[0],p2[1],z1,p2[0],p2[1],z2,p1[0],p1[1],z2];
  g.setAttribute("position",new THREE.Float32BufferAttribute(a,3));g.setIndex([0,1,2,0,2,3]);g.computeVertexNormals();const m=new THREE.Mesh(g,mat);
  const nx=-(p2[1]-p1[1]),ny=p2[0]-p1[0],l=Math.hypot(nx,ny);m.position.set(nx/l*lift*Math.sign(ny||1),ny/l*lift*Math.sign(ny||1),0);return m}
/* jednoduchá fyzika úlomku (deterministická): start p,v,ω; gravitace, odraz od země */
function sim(p0,v0,w0,tau,half){const p=p0.clone(),v=v0.clone(),r=new THREE.Vector3(),w=w0.clone();let dt=1/120,t=0;
  while(t<tau){const h=Math.min(dt,tau-t);v.y-=9.8*h;p.addScaledVector(v,h);r.addScaledVector(w,h);
    if(p.y<half){p.y=half;if(v.y<0)v.y*=-.32;v.x*=.72;v.z*=.72;w.multiplyScalar(.6);if(Math.abs(v.y)<.25)v.y=0}t+=h}
  return {p,r}}

function carScene(el,mode){
  const B=base(el,new THREE.Vector3(4.6,3.1,7.6),new THREE.Vector3(.5,.75,0),30);
  const {scene,camera,LM}=B,TA=.35,TB=1.62,TH=2.0,TF=2.28,END=5.5,play=mode==="play";
  const tex=softTex();
  /* silnice a okolí */
  const road=new THREE.Mesh(new THREE.PlaneGeometry(40,3.4),new THREE.MeshStandardMaterial({color:0x262626,roughness:1}));road.rotation.x=-Math.PI/2;road.position.set(-4,.002,0);road.receiveShadow=true;scene.add(road);
  const lineGeo=(pts)=>{const g=new LineSegmentsGeometry();g.setPositions(pts);return g};
  const edgeL=[];for(const z of [-1.7,1.7])edgeL.push(-24,.006,z,16,.006,z);
  scene.add(new LineSegments2(lineGeo(edgeL),LM(C.edge,1.6,.45)));
  const dash=[];for(let x=-24;x<14;x+=2.2)dash.push(x,.006,0,x+1.1,.006,0);scene.add(new LineSegments2(lineGeo(dash),LM(C.edge,1.6,.25)));
  /* vzdálené stromy a kopce (nízkopolygonové, jen hrany) */
  const farMat=LM(C.edge,1.2,.28);
  [[-9,-6,1.1],[-6,-7.5,1.4],[-12,-5,.9],[-3,-8,1.2],[1,-7,1],[5,-6.5,1.3],[-14,3.5,1.2],[-10,4.5,.9]].forEach(([x,z,s])=>{const g=new THREE.Group();const cg=new THREE.ConeGeometry(.65*s,1.9*s,6);cg.translate(0,1.55*s,0);
    g.add(new THREE.Mesh(cg,new THREE.MeshBasicMaterial({color:C.bg})));g.add(edges(B,cg,30,farMat));g.add(new LineSegments2(lineGeo([0,0,0,0,.6*s,0]),farMat));g.position.set(x,0,z);scene.add(g)});
  /* strom */
  const tree=new THREE.Group();tree.position.set(2.66,0,-.42);tree.scale.setScalar(.84);scene.add(tree);
  tree.add(withEdges(B,new THREE.CylinderGeometry(.2,.3,2.7,10).translate(0,1.35,0),solid(0x4a3f36,{roughness:.95}),30));
  const br=new THREE.CylinderGeometry(.05,.09,1.1,6).translate(0,.55,0);const b1=withEdges(B,br,solid(C.trunk),30);b1.position.set(0,1.75,0);b1.rotation.z=-.7;tree.add(b1);
  const b2=withEdges(B,br.clone(),solid(C.trunk),30);b2.position.set(0,2.0,.05);b2.rotation.set(.5,0,.55);b2.scale.setScalar(.8);tree.add(b2);
  [[0,3.0,0,1.05],[.8,2.7,.2,.8],[-.65,2.65,-.05,.78],[.15,3.65,-.2,.75]].forEach(([x,y,z,r],i)=>{const c=withEdges(B,new THREE.IcosahedronGeometry(r,0),solid(0x34463a,{flatShading:true,roughness:.9}),30,LM(C.edge,1.7,.9));c.position.set(x,y,z);c.rotation.set(i*.7,i*1.3,i*.4);tree.add(c)});
  /* auto */
  const car=new THREE.Group();scene.add(car);const bodyG=new THREE.Group();car.add(bodyG);
  const shape=shapeFromPath(BODY);
  const bodyGeo=new THREE.ExtrudeGeometry(shape,{depth:1.7,bevelEnabled:true,bevelThickness:.07,bevelSize:.05,bevelSegments:2,curveSegments:10,steps:5});bodyGeo.translate(0,0,-.85);
  const bodyMat=solid(0x5a6068,{roughness:.42,metalness:.18});const body=new THREE.Mesh(bodyGeo,bodyMat);body.castShadow=true;body.receiveShadow=true;bodyG.add(body);
  const bodyE=edges(B,bodyGeo,22,LM(C.edge,2.3));bodyG.add(bodyE);
  const cabGeo=new THREE.ExtrudeGeometry(shapeFromPath(CABIN),{depth:1.36,bevelEnabled:true,bevelThickness:.07,bevelSize:.05,bevelSegments:2,curveSegments:10});cabGeo.translate(0,0,-.68);
  const cab=new THREE.Mesh(cabGeo,bodyMat);cab.castShadow=true;bodyG.add(cab);bodyG.add(edges(B,cabGeo,22,LM(C.edge,2.2)));
  const glassM=new THREE.MeshStandardMaterial({color:C.glass,roughness:.15,metalness:.6,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  const winS=[[[376,192],[396,170],[404,167],[420,167],[420,192]],[[428,192],[428,167],[444,167],[454,172],[472,192]]];
  const winGeo=[];winS.forEach(pts=>{const s=new THREE.Shape();pts.forEach(([x,y],i)=>i?s.lineTo(X(x),Y(y)):s.moveTo(X(x),Y(y)));const g=new THREE.ExtrudeGeometry(s,{depth:1.52,bevelEnabled:false});g.translate(0,0,-.76);winGeo.push(g);
    const m=new THREE.Mesh(g,glassM);bodyG.add(m);bodyG.add(edges(B,g,30,LM(C.edge,1.8)))});
  const ws=quad([X(492),Y(199)],[X(462),Y(166)],-.72,.72,glassM,.075),rw=quad([X(338),Y(199)],[X(368),Y(168)],-.72,.72,glassM,.075);bodyG.add(ws,rw);
  const lamp=(x,y,z,col,e)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(.06,.1,.3),new THREE.MeshStandardMaterial({color:col,emissive:col,emissiveIntensity:e}));m.position.set(x,y,z);return m};
  const heads=[lamp(X(549),Y(213),.58,0xfff3c4,1.4),lamp(X(549),Y(213),-.58,0xfff3c4,1.4)];heads.forEach(h=>bodyG.add(h));
  bodyG.add(lamp(X(301),Y(212),.6,0xb3261e,.9),lamp(X(301),Y(212),-.6,0xb3261e,.9));
  /* kola */
  const wheels=[];[[X(345),.8],[X(345),-.8],[X(500),.8],[X(500),-.8]].forEach(([x,z])=>{const w=new THREE.Group();w.position.set(x,.37,z);car.add(w);
    const tg=new THREE.CylinderGeometry(.37,.37,.25,28);tg.rotateX(Math.PI/2);const tire=withEdges(B,tg,solid(C.tire,{roughness:.95,metalness:0}),35);w.add(tire);
    const rg=new THREE.CylinderGeometry(.24,.24,.262,32);rg.rotateX(Math.PI/2);const rim=withEdges(B,rg,solid(0x8a8f96,{roughness:.35,metalness:.5}),40,LM(C.edge,1.5));w.add(rim);
    const sm=solid(0x2a2a2a);for(let k=0;k<5;k++){const sp=new THREE.Mesh(new THREE.BoxGeometry(.05,.2,.03),sm);sp.geometry.translate(0,.1,0);sp.rotation.z=k*Math.PI*2/5;sp.position.z=z>0?.135:-.135;w.add(sp)}
    const hb=new THREE.Mesh(new THREE.CylinderGeometry(.05,.05,.28,12),solid(0xbfbfbf,{metalness:.6,roughness:.3}));hb.rotation.x=Math.PI/2;w.add(hb);wheels.push(w)});
  /* nárazník (odpadne) */
  const bumpGeo=new THREE.BoxGeometry(.12,.15,1.62);const bump=withEdges(B,bumpGeo,solid(C.body,{roughness:.6}),30);scene.add(bump);
  /* deformace přídě (pozice originálu → zmačkaná) */
  const dPos=(arr,orig,a)=>{for(let i=0;i<arr.length;i+=3){const x=orig[i],y=orig[i+1],z=orig[i+2];const x0=1.25,d=clamp((x-x0)/(2.3-x0),0,1);
    arr[i]=x-a*d*.5;arr[i+1]=y+a*(d*d*.28*(y>.75?1:.35)+d*.05*Math.sin(z*9+x*13));arr[i+2]=z*(1-a*d*.07)+a*d*.04*Math.sin(y*11+x*5)}};
  const bOrig=bodyGeo.attributes.position.array.slice();const eSrc=bodyE.userData.src.attributes.position.array,eOrig=eSrc.slice(),eArr=new Float32Array(eOrig.length);let lastA=-1;
  const crumple=a=>{if(Math.abs(a-lastA)<.004)return;lastA=a;dPos(bodyGeo.attributes.position.array,bOrig,a);bodyGeo.attributes.position.needsUpdate=true;bodyGeo.computeVertexNormals();
    dPos(eArr,eOrig,a);bodyE.geometry.setPositions(eArr)};
  /* prasklé sklo */
  const crack=[];const cp=[X(474),Y(180)];[[466,172],[470,187],[483,183],[476,170],[488,190]].forEach(([x,y])=>crack.push(cp[0],cp[1],.3,X(x),Y(y),.3+(x-474)*.01));
  const crackL=new LineSegments2(lineGeo(crack),LM(C.edge,1.6,.9));crackL.position.copy(ws.position);bodyG.add(crackL);
  /* stopy smyku */
  const skMat=LM(C.edge,2,.4);const skids=[-.8,.8].map(z=>{const l=new LineSegments2(lineGeo([0,.008,0,1,.008,0]),skMat);l.position.set(0,0,z);scene.add(l);return l});
  /* světlo reflektorů */
  const spot=new THREE.SpotLight(0xfff1d0,0,9,.5,.6,1.2);spot.position.set(X(548),.65,0);scene.add(spot);scene.add(spot.target);
  /* záblesk, úlomky, střepy, listí */
  const flash=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,color:0xffe8c0,blending:THREE.AdditiveBlending,depthWrite:false,transparent:true,opacity:0}));flash.position.set(2.3,.8,.2);scene.add(flash);
  const ringM=new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0,side:THREE.DoubleSide,depthWrite:false});const ring=new THREE.Mesh(new THREE.RingGeometry(.93,1,48),ringM);ring.position.set(2.3,.8,.3);scene.add(ring);
  const IP=new THREE.Vector3(2.3,.75,0);
  const pieces=[];for(let i=0;i<16;i++){const glass=i%2===0;const g=glass?new THREE.TetrahedronGeometry(.06+hash(i)*.05,0):new THREE.BoxGeometry(.12+hash(i+3)*.1,.04,.08);
    const m=withEdges(B,g,glass?new THREE.MeshStandardMaterial({color:0x9fc4e0,roughness:.1,metalness:.4,transparent:true,opacity:.7}):solid(C.body),10,LM(C.edge,1.4,.9));
    const a=-.9+hash(i+7)*2.6,sp=2.2+hash(i+11)*2.8;
    m.userData={p0:IP.clone().add(new THREE.Vector3(-.1,(hash(i+2)-.3)*.4,(hash(i+5)-.5)*1.4)),v0:new THREE.Vector3(Math.cos(a)*sp*.6,1.5+hash(i+13)*3,(hash(i+17)-.5)*3.2),w0:new THREE.Vector3(hash(i)*14-7,hash(i+1)*14-7,hash(i+2)*14-7),half:glass?.03:.02};
    m.visible=false;scene.add(m);pieces.push(m)}
  const leafS=new THREE.Shape();leafS.moveTo(0,0);leafS.quadraticCurveTo(.06,.07,.14,0);leafS.quadraticCurveTo(.06,-.07,0,0);
  const leaves=[];for(let i=0;i<12;i++){const g=new THREE.ShapeGeometry(leafS);const m=withEdges(B,g,new THREE.MeshStandardMaterial({color:C.leaf,side:THREE.DoubleSide}),1,LM(C.edge,1.3,.85));
    m.userData={x0:2.62+(hash(i+30)-.5)*2.2,y0:2.4+hash(i+31)*1.2,z0:-.15+(hash(i+32)-.5)*1.6,dx:(hash(i+33)-.5)*1.4,ph:hash(i+34)*6,sp:.75+hash(i+35)*.4,d:TH+.05+i*.09};scene.add(m);leaves.push(m)}
  /* oheň */
  const fire=new THREE.Group();fire.position.set(1.72,1.0,0);car.add(fire);
  const prof=[[0,0],[.13,.06],[.19,.2],[.18,.36],[.13,.55],[.07,.75],[.025,.92],[0,1]].map(([x,y])=>new THREE.Vector2(x,y));
  const flameGeo=new THREE.LatheGeometry(prof,14);
  {const pa=flameGeo.attributes.position;for(let i=0;i<pa.count;i++){const y=pa.getY(i);pa.setX(i,pa.getX(i)+Math.sin(y*5.5)*.035*y);pa.setZ(i,pa.getZ(i)+Math.cos(y*4.2)*.03*y)}flameGeo.computeVertexNormals()}
  const fOut=new THREE.MeshBasicMaterial({color:C.orange,transparent:true,opacity:.42,blending:THREE.AdditiveBlending,depthWrite:false});
  const fIn=new THREE.MeshBasicMaterial({color:0xffc04a,transparent:true,opacity:.55,blending:THREE.AdditiveBlending,depthWrite:false});
  const fLine=LM(C.orange,2.1,1);
  const tongues=[[0,0,0,1.15],[-.3,-.02,.25,.8],[.24,0,-.24,.85],[-.12,0,-.4,.66],[.3,-.08,.32,.6],[-.42,-.05,-.12,.52],[.06,-.02,.44,.5],[.42,-.15,0,.42],[-.2,-.04,.46,.4]].map(([x,y,z,s],i)=>{const g=new THREE.Group();g.position.set(x,y,z);
    const o=new THREE.Mesh(flameGeo,fOut);g.add(o);const e=new LineSegments2(new LineSegmentsGeometry().fromEdgesGeometry(new THREE.EdgesGeometry(flameGeo,32)),fLine);g.add(e);
    const inn=new THREE.Mesh(flameGeo,fIn);inn.scale.set(.55,.6,.55);g.add(inn);g.userData={s,i,d:TF+i*.09};fire.add(g);return g});
  const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,color:C.orange,blending:THREE.AdditiveBlending,depthWrite:false,transparent:true,opacity:0}));glow.scale.set(3.2,3.2,1);glow.position.set(1.8,1.4,0);car.add(glow);
  const fireL=new THREE.PointLight(0xff8a3a,0,7,1.6);fireL.position.set(1.8,1.7,.5);car.add(fireL);
  const NE=36,eGeo=new THREE.BufferGeometry(),ePos=new Float32Array(NE*3);eGeo.setAttribute("position",new THREE.BufferAttribute(ePos,3));
  const embers=new THREE.Points(eGeo,new THREE.PointsMaterial({color:0xffa040,size:.06,map:tex,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));scene.add(embers);
  const smokes=[];for(let i=0;i<12;i++){const s=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,color:0x8a8a8a,transparent:true,opacity:0,depthWrite:false}));scene.add(s);smokes.push(s)}
  const tsm=[];for(let i=0;i<6;i++){const s=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,color:0xbbbbbb,transparent:true,opacity:0,depthWrite:false}));scene.add(s);tsm.push(s)}
  const puffs=[];for(let i=0;i<5;i++){const s=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,color:0x9a9a9a,transparent:true,opacity:0,depthWrite:false}));scene.add(s);puffs.push(s)}
  const look=new THREE.Vector3();
  const xAt=t=>{const u=clamp((t-TA)/(TH-TA),0,1);return -15*(1-(u+.35*u*(1-u)))};
  const update=t=>{
    if(!play)t=Math.max(t,END);
    const tau=t-TH,hit=tau>=0;
    /* jízda */
    let x=xAt(t);if(hit){x+=-.3*Math.exp(-5*tau)*Math.sin(7.5*tau)}
    car.position.x=x;
    const dist=xAt(Math.min(t,TH))-xAt(0);wheels.forEach(w=>w.rotation.z=-dist/.37);
    const drive=t>TA&&t<TH;
    bodyG.position.y=drive?Math.sin(t*38)*.008:0;
    let pitch=0;if(t>TB&&!hit)pitch=-.04*sstep(TB,TB+.15,t);if(hit)pitch=.055*Math.exp(-5*tau)*Math.sin(9*tau)-.02*Math.exp(-8*tau);
    bodyG.rotation.z=pitch;bodyG.position.x=0;
    bodyG.scale.x=hit?1-.045*Math.exp(-9*tau):1;
    crumple(hit?sstep(0,.12,tau):0);
    crackL.visible=hit;heads.forEach(h=>h.material.emissiveIntensity=hit?0:1.4);
    spot.intensity=hit||t<TA?0:22;spot.target.position.set(car.position.x+X(548)+4,0,0);spot.position.set(car.position.x+X(548),.7,0);
    /* nárazník */
    if(!hit){bump.position.set(car.position.x+X(549),.43,0);bump.rotation.set(0,0,0)}
    else{const s=sim(new THREE.Vector3(2.28,.43,0),new THREE.Vector3(.4,1.6,.9),new THREE.Vector3(1.2,2.5,5.5),tau,.075);bump.position.copy(s.p);bump.rotation.set(s.r.x*.4,s.r.y*.4,s.r.z*.6)}
    /* smyk + kouř pneumatik */
    skids.forEach(l=>{const a=sstep(TB,TH,t);const x2=car.position.x+X(345),x1=x2-a*1.4;l.geometry.setPositions([x1,.008,0,Math.max(x1+.01,x2),.008,0]);l.visible=a>0;
      const x4=car.position.x+X(500);if(l.userData.f==null){}});
    tsm.forEach((s,i)=>{const d=t-TB-i*.06;const on=d>0&&d<1.2;s.visible=on;if(on){const u=d/1.2;s.position.set(car.position.x+X(345)-.4-u*.8-(i%3)*.2,.25+u*.5,(i%2?.8:-.8));s.scale.setScalar(.4+u*1.4);s.material.opacity=.32*(1-u)}});
    puffs.forEach((s,i)=>{const d=((t-TA-i*.28)%1.4+1.4)%1.4,on=t>TA&&t<TH+.6&&t-TA>i*.28;s.visible=on;if(on){const u=d/1.4;s.position.set(car.position.x+X(300)-.3-u*1.2,.3+u*.35,.5);s.scale.setScalar(.15+u*.6);s.material.opacity=.3*(1-u)}});
    /* náraz */
    flash.material.opacity=hit?Math.max(0,1-tau/.35)*1.2:0;flash.scale.setScalar(hit?1+tau*9:0.01);
    ringM.opacity=hit?Math.max(0,.8-tau/.4):0;ring.scale.setScalar(hit?.25+tau*3.2:0.01);ring.lookAt(camera.position);
    pieces.forEach(m=>{m.visible=hit;if(hit){const u=m.userData,s=sim(u.p0,u.v0,u.w0,tau,u.half);m.position.copy(s.p);m.rotation.set(s.r.x,s.r.y,s.r.z)}});
    tree.rotation.z=hit?.05*Math.exp(-3*tau)*Math.sin(14*tau):0;tree.rotation.x=hit?.02*Math.exp(-3*tau)*Math.sin(11*tau+1):0;
    leaves.forEach(m=>{const u=m.userData,d=t-u.d;m.visible=d>0;if(d<=0)return;const fallT=u.y0/u.sp;const k=Math.min(d,fallT);
      const y=Math.max(.012,u.y0-u.sp*k);m.position.set(u.x0+u.dx*k+.25*Math.sin(k*3+u.ph),y,u.z0+.15*Math.cos(k*2.6+u.ph));
      m.rotation.set(y<=.012?-Math.PI/2:Math.sin(k*4+u.ph)*1.2,u.ph,y<=.012?u.ph:Math.cos(k*3.3+u.ph)*1.1)});
    /* oheň */
    const fOn=t>TF;let fi=0;
    tongues.forEach(g=>{const u=g.userData,a=sstep(u.d,u.d+.45,t);fi+=a;const n1=noise(t*7+u.i*13),n2=noise(t*5.3+u.i*7.7);
      const s=u.s*a*(1+.08*Math.sin(t*1.7+u.i));g.scale.set(s*(1+.14*n2),s*(1+.28*n1+.08*Math.sin(t*23+u.i*3)),s*(1+.14*n2));g.rotation.set(n2*.2,t*(1.2+u.i*.13)+u.i,n1*.22);g.visible=a>0});
    glow.material.opacity=fOn?.35*sstep(TF,TF+.6,t)*(.85+.15*noise(t*9)):0;
    fireL.intensity=fOn?sstep(TF,TF+.5,t)*(16+6*noise(t*11)):0;
    for(let i=0;i<NE;i++){const per=1.6+hash(i)*1.2,ph=hash(i+40)*per,d=t-TF-.4-ph;const on=fOn&&d>0;const u=on?(d%per)/per:0;
      ePos[i*3]=on?car.position.x+1.72+(hash(i+50)-.5)*.6+Math.sin(u*6+i)*.15:1e3;ePos[i*3+1]=on?1.1+u*2.6:0;ePos[i*3+2]=on?(hash(i+60)-.5)*.7:0}
    eGeo.attributes.position.needsUpdate=true;
    smokes.forEach((s,i)=>{const per=3.2,d=t-TF-.6-i*(per/smokes.length);const on=fOn&&d>0;s.visible=on;if(!on)return;const u=(d%per)/per;
      s.position.set(car.position.x+1.7+u*.9+Math.sin(u*5+i)*.2,1.8+u*3.2,(hash(i+70)-.5)*.5);s.scale.setScalar(.5+u*2.4);s.material.opacity=.22*Math.sin(Math.PI*u)});
    /* kamera */
    const follow=sstep(TA,TH,t);camera.position.set(lerp(5.6,4.6,follow),lerp(3.3,3.1,follow),lerp(8.3,7.6,follow));look.set(lerp(-2.6,.5,follow),.75,0);
    if(hit){const k=Math.exp(-6*tau)*.12;camera.position.x+=noise(tau*40)*k;camera.position.y+=noise(tau*37+5)*k;look.x+=noise(tau*33+9)*k*.5}
    camera.fov=hit?30-3*Math.exp(-4*tau)*Math.min(1,tau*12):30;camera.updateProjectionMatrix();camera.lookAt(look);
  };
  if(!play)update(END);
  return finish(B,{update,end:END})}

/* ================================ ČLOVĚK ================================ */
const PS={hip:[0,0],tor:2,ua1:-10,fa1:-8,ua2:10,fa2:-6,th1:-2,sh1:2,th2:4,sh2:0},
      PC={hip:[0,3],tor:14,ua1:-62,fa1:157,ua2:-4,fa2:-12,th1:-12,sh1:14,th2:8,sh2:6},
      PK={hip:[0,31],tor:24,ua1:-62,fa1:157,ua2:-34,fa2:-18,th1:-70,sh1:70,th2:-5,sh2:95},
      PF={hip:[6,42],tor:70,ua1:-68,fa1:-4,ua2:-64,fa2:-6,th1:-80,sh1:82,th2:-4,sh2:96},
      PR={hip:[0,0],tor:-4,ua1:-16,fa1:-6,ua2:-12,fa2:-8,th1:-88,sh1:88,th2:-84,sh2:86};
const JN=["tor","ua1","fa1","ua2","fa2","th1","sh1","th2","sh2"];
const WK={th1:[[0,0],[25,-17],[75,16],[100,0]],th2:[[0,0],[25,16],[75,-17],[100,0]],sh1:[[0,0],[12,16],[25,4],[62,0],[75,3],[100,0]],sh2:[[0,0],[25,3],[50,0],[62,16],[75,4],[100,0]],
  ua1:[[0,0],[25,15],[75,-15],[100,0]],ua2:[[0,0],[25,-15],[75,15],[100,0]],hip:[[0,0],[25,2],[50,-1],[75,2],[100,0]]};
const kfv=(a,p)=>{for(let i=1;i<a.length;i++)if(p<=a[i][0]){const u=(p-a[i-1][0])/(a[i][0]-a[i-1][0]);const e=u*u*(3-2*u);return lerp(a[i-1][1],a[i][1],e)}return a[a.length-1][1]};
function makeMan(B,o){
  const mat=solid(0x4a4d52,{roughness:.6,metalness:.05,transparent:true});const om=new THREE.MeshBasicMaterial({color:C.edge,side:THREE.BackSide,transparent:true});
  const cap=(r,l)=>new THREE.CapsuleGeometry(r,l,6,14);
  const part=(geo,t)=>outlined(geo,mat,t||.014,om);
  const root=new THREE.Group(),hip=new THREE.Group();root.add(hip);
  const J={};const joint=(name,parent,x,y,z)=>{const g=new THREE.Group();g.position.set(x,y,z);parent.add(g);J[name]=g;return g};
  const pel=part(cap(.12,.14));pel.rotation.x=Math.PI/2;pel.position.y=.02;hip.add(pel);
  const tor=joint("tor",hip,0,0,0);const tb=part(cap(.14,.3));tb.position.y=.31;tb.scale.set(.85,1,1);tor.add(tb);
  const neck=part(cap(.045,.08));neck.position.y=.62;tor.add(neck);
  const head=part(new THREE.SphereGeometry(.125,24,18));head.position.set(.01,.79,0);tor.add(head);
  const nose=part(new THREE.SphereGeometry(.028,12,8),.01);nose.position.set(.13,.79,0);tor.add(nose);
  const arm=(i,z)=>{const ua=joint("ua"+i,tor,0,.52,z);const u=part(cap(.052,.21));u.position.y=-.155;ua.add(u);
    const fa=joint("fa"+i,ua,0,-.31,0);const f=part(cap(.045,.19));f.position.y=-.14;fa.add(f);const h=part(new THREE.SphereGeometry(.055,14,10));h.position.y=-.3;fa.add(h);return fa};
  const leg=(i,z)=>{const th=joint("th"+i,hip,0,0,z);const u=part(cap(.075,.29));u.position.y=-.22;th.add(u);
    const sh=joint("sh"+i,th,0,-.44,0);const s=part(cap(.06,.3));s.position.y=-.21;sh.add(s);const f=part(cap(.05,.13));f.rotation.z=Math.PI/2;f.position.set(.06,-.43,0);sh.add(f)};
  leg(2,-.1);leg(1,.1);arm(2,-.21);const fa1=arm(1,.21);
  const heart=new THREE.Group();heart.position.set(.12,.4,-.02);tor.add(heart);
  const hs=new THREE.Shape();hs.moveTo(0,.6);hs.bezierCurveTo(-1,1.8,-2.2,.2,-1.4,-.8);hs.lineTo(0,-2.4);hs.lineTo(1.4,-.8);hs.bezierCurveTo(2.2,.2,1,1.8,0,.6);
  const halfL=new THREE.Shape([new THREE.Vector2(0,.6),new THREE.Vector2(-.6,1.3),new THREE.Vector2(-1.6,1.1),new THREE.Vector2(-2,.1),new THREE.Vector2(-1.4,-.8),new THREE.Vector2(0,-2.4),new THREE.Vector2(-.2,-1.6),new THREE.Vector2(.3,-1.1),new THREE.Vector2(-.1,-.4)]);
  const halfR=new THREE.Shape([new THREE.Vector2(0,.6),new THREE.Vector2(.6,1.3),new THREE.Vector2(1.6,1.1),new THREE.Vector2(2,.1),new THREE.Vector2(1.4,-.8),new THREE.Vector2(0,-2.4),new THREE.Vector2(-.2,-1.6),new THREE.Vector2(.3,-1.1),new THREE.Vector2(-.1,-.4)]);
  const hm=new THREE.MeshStandardMaterial({color:C.red,emissive:C.red,emissiveIntensity:.55,roughness:.35});
  const hg=s=>{const g=new THREE.ExtrudeGeometry(s,{depth:.5,bevelEnabled:true,bevelThickness:.25,bevelSize:.2,bevelSegments:3,curveSegments:10});g.translate(0,0,-.25);g.scale(.032,.032,.032);return g};
  const hL=new THREE.Mesh(hg(halfL),hm),hR=new THREE.Mesh(hg(halfR),hm);[hL,hR].forEach(m=>{m.rotation.y=Math.PI/2;heart.add(m)});
  const hLight=new THREE.PointLight(C.red,0,1.6,2);heart.add(hLight);
  const mats=[mat,om];
  return {root,hip,J,heart,hL,hR,hLight,fa1,mats,setOpacity:a=>{mat.opacity=a;om.opacity=a;mat.depthWrite=a>.98;om.depthWrite=a>.98;hm.transparent=a<1;hm.opacity=a}}}
function applyPose(m,P,W){const w=W||{};m.hip.position.set(P.hip[0]/100,-P.hip[1]/100-(w.hip||0)/100,0);
  JN.forEach(j=>{m.J[j].rotation.z=-((P[j]||0)+(w[j]||0))*DEG})}
const mix=(A,Bp,u)=>{const o={hip:[lerp(A.hip[0],Bp.hip[0],u),lerp(A.hip[1],Bp.hip[1],u)]};JN.forEach(j=>o[j]=lerp(A[j],Bp[j],u));return o};
function personScene(el,mode){
  const B=base(el,new THREE.Vector3(2.5,1.35,4.15),new THREE.Vector3(.1,.88,0),30);
  const {scene,camera,LM}=B,play=mode==="play",pre=mode==="pre";
  const TI=1.75,E0=.3,DW=3.7,WP=.62,WS=.3,TR0=3.15,TRD=1.55,END=5.2,HIPY=.905;
  /* podlaha: jemná mřížka, ať je cítit prostor */
  const grid=[];for(let x=-6;x<=6;x+=.6)grid.push(x,.002,-3,x,.002,3);for(let z=-3;z<=3;z+=.6)grid.push(-6,.002,z,6,.002,z);
  const gg=new LineSegmentsGeometry();gg.setPositions(grid);scene.add(new LineSegments2(gg,LM(C.edge,1,.08)));
  /* EKG – „hologram“ za postavou */
  const P=[[0,0]];let x=0;const R=[];
  for(let b=0;b<3;b++){P.push([x+14,0],[x+18,-5],[x+22,0],[x+28,0],[x+31,4],[x+35,-30]);R.push(P.length-1);P.push([x+39,11],[x+42,0],[x+52,0],[x+58,-8],[x+66,0]);x+=86;P.push([x,0])}
  P.push([x+4,0],[x+8,-38]);const I=P.length-1;P.push([x+13,24],[x+19,-30],[x+24,18],[x+30,-20],[x+35,12],[x+41,-12],[x+47,8]);let xx=x+47;for(let i=0;i<10;i++){xx+=6;P.push([xx,(i%2?1:-1)*Math.max(1.5,7-i*.6)])}
  const cum=[0];for(let i=1;i<P.length;i++)cum.push(cum[i-1]+Math.hypot(P[i][0]-P[i-1][0],P[i][1]-P[i-1][1]));const LT=cum[cum.length-1];
  const fi=cum[I]/LT,ED=(TI-E0)/fi,TB=R.map(i=>E0+ED*cum[i]/LT);
  const epts=[];P.forEach(([a,b])=>epts.push(-2.1+a*.0105,2.35-b*.0105,-1.1));
  const eg=new LineGeometry();eg.setPositions(epts);const eMat=LM(C.edge,2,.85);const ecg=new Line2(eg,eMat);scene.add(ecg);const nSeg=P.length-1;
  /* chodec */
  const man=makeMan(B);scene.add(man.root);
  const bag=new THREE.Group();const bagM=solid(0x5b4636,{roughness:.55});
  const bb=withEdges(B,new THREE.BoxGeometry(.4,.29,.1),bagM,30,LM(C.edge,1.8));bb.position.y=-.2;bag.add(bb);
  const hd=new THREE.Mesh(new THREE.TorusGeometry(.06,.012,8,16,Math.PI),solid(0x777777));hd.position.y=-.05;bag.add(hd);
  bag.position.set(0,-.32,0);man.fa1.add(bag);
  const freeBag=bag.clone();freeBag.traverse(o=>{if(o.material&&o.material.isMeshStandardMaterial)o.material=o.material.clone()});scene.add(freeBag);freeBag.visible=false;
  /* infarkt: kruh a záblesk */
  const tex=softTex();
  const ringM=new THREE.MeshBasicMaterial({color:C.red,transparent:true,opacity:0,side:THREE.DoubleSide,depthWrite:false});const ring=new THREE.Mesh(new THREE.RingGeometry(.92,1,48),ringM);scene.add(ring);
  const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,color:C.red,blending:THREE.AdditiveBlending,depthWrite:false,transparent:true,opacity:0}));scene.add(glow);
  /* vozík */
  const chair=new THREE.Group();scene.add(chair);
  const tube=new THREE.MeshStandardMaterial({color:0xcfcfcf,roughness:.35,metalness:.6});
  const T=(a,b,r)=>{const v=new THREE.Vector3().subVectors(b,a),l=v.length();const g=new THREE.CylinderGeometry(r||.016,r||.016,l,8);const m=new THREE.Mesh(g,tube);m.castShadow=true;m.position.copy(a).addScaledVector(v,.5);m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize());chair.add(m)};
  const V=(x,y,z)=>new THREE.Vector3(x,y,z);
  [-.27,.27].forEach(z=>{T(V(-.12,.5,z),V(.42,.5,z));T(V(-.12,.5,z),V(-.12,1.12,z));T(V(-.12,1.12,z),V(-.26,1.12,z));T(V(.42,.5,z),V(.5,.12,z));T(V(.42,.5,z),V(.4,.18,z));T(V(.5,.12,z),V(.64,.12,z))});
  T(V(-.12,.5,-.27),V(-.12,.5,.27));T(V(.42,.5,-.27),V(.42,.5,.27));
  const seat=withEdges(B,new THREE.BoxGeometry(.54,.04,.52),solid(0x2b2b2b),30,LM(C.edge,1.6));seat.position.set(.15,.53,0);chair.add(seat);
  const back=withEdges(B,new THREE.BoxGeometry(.03,.42,.52),solid(0x2b2b2b),30,LM(C.edge,1.6));back.position.set(-.13,.86,0);chair.add(back);
  const om=new THREE.MeshBasicMaterial({color:C.edge,side:THREE.BackSide});
  const wheelsC=[];[-.33,.33].forEach(z=>{const w=new THREE.Group();w.position.set(0,.33,z);chair.add(w);
    w.add(outlined(new THREE.TorusGeometry(.31,.024,12,48),solid(0x1a1a1a,{roughness:.9}),.01,om));
    const rim=new THREE.Mesh(new THREE.TorusGeometry(.27,.008,8,40),tube);rim.position.z=z>0?.035:-.035;w.add(rim);
    for(let k=0;k<8;k++){const s=new THREE.Mesh(new THREE.CylinderGeometry(.004,.004,.58,4),tube);s.rotation.z=k*Math.PI/8;w.add(s)}
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(.03,.03,.06,12),tube);hub.rotation.x=Math.PI/2;w.add(hub);wheelsC.push(w)});
  [-.22,.22].forEach(z=>{const c=outlined(new THREE.TorusGeometry(.06,.016,8,24),solid(0x1a1a1a),.008,om);c.position.set(.56,.07,z);chair.add(c);T(V(.5,.12,z),V(.56,.07,z),.01)});
  const rider=makeMan(B);rider.root.position.set(.08,.55,0);chair.add(rider.root);applyPose(rider,PR);rider.hR.position.set(0,0,0);
  rider.hL.position.z=-.012;rider.hR.position.z=.012;rider.hL.rotation.x=-.18;rider.hR.rotation.x=.18;rider.hLight.intensity=.25;
  const camB=new THREE.Vector3(2.5,1.35,4.15),look=new THREE.Vector3(.15,.88,0);
  const poseAt=t=>{const k=[[0,PS],[TI,PS],[TI+.28,PC],[TI+.78,PK],[TI+1.2,PF]];for(let i=1;i<k.length;i++)if(t<=k[i][0]){const u=(t-k[i-1][0])/(k[i][0]-k[i-1][0]);return mix(k[i-1][1],k[i][1],eio(clamp(u,0,1)))}return PF};
  const tmpQ=new THREE.Quaternion(),tmpP=new THREE.Vector3();
  const update=t=>{
    if(!play&&!pre)t=Math.max(t,END);
    /* chodec */
    const walking=play&&t>WS&&t<WS+2*WP;const wph=walking?((t-WS)%WP)/WP*100:0;
    const W={};if(walking)Object.keys(WK).forEach(j=>W[j]=kfv(WK[j],wph));
    const wx=pre?-1.96:play?lerp(-1.96,0,clamp((t-WS)/(2*WP),0,1)):0;
    man.root.position.set(wx,HIPY,0);
    applyPose(man,play?poseAt(t):PS,W);
    if(pre){const br=Math.sin(t*1.6)*.006;man.J.tor.rotation.z+=br;}
    const op=pre?.42:play?(t<.15?lerp(.42,1,t/.15):t<3.0?1:clamp(1-(t-3)/.6,0,1)):0;
    man.root.visible=op>.001;man.setOpacity(op);bagM.transparent=op<1;bagM.opacity=op;
    /* kufřík: v ruce svisle, při infarktu vypadne */
    const drop=play&&t>=TI+.03;
    bag.visible=!drop&&man.root.visible;
    man.root.updateMatrixWorld(true);man.fa1.getWorldQuaternion(tmpQ);bag.quaternion.copy(tmpQ.invert());
    freeBag.visible=play?drop:!pre;
    if(freeBag.visible){bag.updateMatrixWorld(true);
      const p0=new THREE.Vector3(.08,HIPY-.3,0.21);/* poloha ruky v okamžiku infarktu */
      const tau=play?t-(TI+.03):9;const s=sim(p0,new THREE.Vector3(.25,.2,.05),new THREE.Vector3(0,0,-2.6),tau,.05);
      const fl=clamp(tau/.5,0,1);freeBag.position.set(s.p.x,Math.max(.05+.15*(1-fl),s.p.y+.15*(1-fl)),s.p.z);freeBag.rotation.set(-Math.PI/2*eio(fl),.35*fl,0)}
    /* srdce */
    let hs=pre?0:1;if(play){hs=sstep(E0,E0+.15,t);TB.forEach(b=>{const d=t-b;if(d>-.07&&d<.14)hs*=1+.3*Math.sin(clamp((d+.07)/.21,0,1)*Math.PI)});
      const d=t-TI;if(d>-.05&&d<.3)hs*=1+.6*Math.sin(clamp((d+.05)/.35,0,1)*Math.PI)}
    man.heart.scale.setScalar(Math.max(.001,hs));
    const cr=play?sstep(TI,TI+.2,t):0;man.hL.position.z=-.012*cr;man.hR.position.z=.012*cr;man.hL.rotation.x=-.18*cr;man.hR.rotation.x=.18*cr;
    man.hLight.intensity=play?(.6+2.2*Math.max(0,hs-1))*op:0;
    man.heart.updateMatrixWorld(true);man.heart.getWorldPosition(tmpP);
    const rd=t-TI;ringM.opacity=play&&rd>0&&rd<.6?.9*(1-rd/.6):0;ring.position.copy(tmpP);ring.scale.setScalar(.05+Math.max(0,rd)*1.1);ring.lookAt(camera.position);
    glow.position.copy(tmpP);glow.material.opacity=play?Math.max(0,hs-1)*1.4*op+(.12*op):0;glow.scale.setScalar(.5+Math.max(0,hs-1)*1.2);
    /* EKG */
    if(play){const prog=clamp((t-E0)/ED,0,1);const L=prog*LT;let n=0;while(n<nSeg&&cum[n+1]<=L)n++;eg.instanceCount=Math.max(0,n);eMat.opacity=.85*(t<TI+.6?1:clamp(1-(t-TI-.6)/.4,0,1));ecg.visible=prog>0&&eMat.opacity>0}else ecg.visible=false;
    /* vozík */
    const rideU=play?clamp((t-TR0)/TRD,0,1):pre?0:1;const ease=1-Math.pow(1-rideU,2.4);
    chair.visible=!pre&&(play?t>TR0:true);chair.position.set(lerp(-3.4,.95,ease),0,.05);
    wheelsC.forEach(w=>w.rotation.z=-(chair.position.x+3.4)/.33);
    const push=play&&t>TR0&&t<TR0+1.44?Math.sin(((t-TR0)/.72)*Math.PI*2-Math.PI/2)*.5+.5:0;
    applyPose(rider,PR,{ua1:-26*push,fa1:-14*push,ua2:-24*push,fa2:-12*push,tor:5*push});
    rider.hLight.intensity=.3+.15*Math.sin(t*2);
    /* kamera: pomalý pohyb kolem scény */
    const orb=play?.12*Math.sin((t/END)*Math.PI*.9)-.04:pre?0:.04;
    camera.position.set(camB.x*Math.cos(orb)-camB.z*Math.sin(orb),camB.y,camB.x*Math.sin(orb)+camB.z*Math.cos(orb));
    look.set(play?lerp(-.7,.45,clamp(t/END,0,1)):pre?-.5:.45,.9,0);
    if(play&&rd>0&&rd<.5){const k=.035*(1-rd/.5);camera.position.x+=noise(rd*40)*k;camera.position.y+=noise(rd*37+3)*k}
    camera.lookAt(look);
  };
  update(play?0:END);
  return finish(B,{update,end:END})}


/* ============================ ALOKACE (fp.html, skupiny al / ar) ============================
   Věž ze 100 kostek (5 × 2 × 10 pater, 1 patro = 10 %): akcie dole, dluhopisy, hotovost nahoře.
   Cílové rozložení čte z CSS proměnné --al na prvku („akcie,dluhopisy,hotovost“) – při přechodu snímků ji
   Morph přepíše a kostky, které mění barvu, se vlnou zespodu přetočí; z prázdné věže kostky spadnou shora. */
function allocScene(el){
  const B=base(el,new THREE.Vector3(3.1,3.3,10.2),new THREE.Vector3(0,1.62,0),20);
  const {scene,camera,LM,renderer}=B,BG=0x161616;scene.background=new THREE.Color(BG);renderer.setClearColor(BG,1);scene.fog=new THREE.Fog(BG,14,26);
  const S=.3,G=.035,NX=5,NZ=2,NY=10,COL=[0xF37520,0xFFB27A,0x6a6a6a];
  const mats=COL.map(c=>solid(c,{roughness:.55,metalness:.05}));
  const geo=new THREE.BoxGeometry(S,S,S),eg=new LineSegmentsGeometry().fromEdgesGeometry(new THREE.EdgesGeometry(geo)),em=LM(C.edge,1.3,.55);
  const ped=withEdges(B,new THREE.BoxGeometry(NX*(S+G)+.3,.08,NZ*(S+G)+.3),solid(0x242424),30,LM(C.edge,1.6,.5));ped.position.y=.04;scene.add(ped);
  const cubes=[];
  for(let n=0;n<100;n++){const ly=Math.floor(n/10),k=n%10,ix=k%NX,iz=Math.floor(k/NX);
    const g=new THREE.Group(),m=new THREE.Mesh(geo,mats[0]);m.castShadow=true;m.receiveShadow=true;g.add(m);g.add(new LineSegments2(eg,em));
    const home=new THREE.Vector3((ix-(NX-1)/2)*(S+G),.08+S/2+ly*(S+G),(iz-(NZ-1)/2)*(S+G));g.position.copy(home);g.visible=false;scene.add(g);
    cubes.push({g,m,home,ly,k,from:-1,to:-1,ts:0})}
  const parse=()=>{const v=(el.style.getPropertyValue("--al")||"").split(",").map(x=>Math.max(0,+x||0));while(v.length<3)v.push(0);
    const tot=v[0]+v[1]+v[2];if(!tot)return new Array(100).fill(-1);
    let c=v.map(x=>Math.round(x*100/tot));const d=100-c[0]-c[1]-c[2];c[c.indexOf(Math.max(...c))]+=d;
    const out=[];c.forEach((x,j)=>{for(let i=0;i<x;i++)out.push(j)});return out};
  let cur="",state=new Array(100).fill(-1);
  const DUR=.75;
  const update=t=>{const key=el.style.getPropertyValue("--al")||"";
    if(key!==cur){cur=key;const nx=parse();cubes.forEach((c,n)=>{const vis=c.from<0?(t-c.ts<DUR+c.d?-1:c.to):c.to;c.from=state[n];c.to=nx[n];c.ts=t+.15;c.d=c.ly*.075+c.k*.012;state[n]=nx[n]})}
    cubes.forEach(c=>{const u=clamp((t-c.ts-c.d)/DUR,0,1),g=c.g;g.rotation.set(0,0,0);g.position.copy(c.home);g.scale.setScalar(1);
      if(c.from===c.to){g.visible=c.to>=0;if(c.to>=0)c.m.material=mats[c.to];return}
      if(c.from<0){/* pád shora */g.visible=u>0;c.m.material=mats[c.to];const e=1-Math.pow(1-u,3);g.position.y=c.home.y+(1-e)*3.2;g.rotation.y=(1-e)*1.2;return}
      if(c.to<0){/* odlet */g.visible=u<1;c.m.material=mats[c.from];g.position.y=c.home.y+eio(u)*1.2;g.scale.setScalar(1-eio(u));return}
      /* přetočení do nové barvy */g.visible=true;const e=eio(u);c.m.material=mats[e<.5?c.from:c.to];g.rotation.x=e*Math.PI;g.position.y=c.home.y+Math.sin(Math.PI*u)*.22;g.position.z=c.home.z+Math.sin(Math.PI*u)*.18});
    camera.position.set(3.1+Math.sin(t*.35)*.35,3.3,10.2);camera.lookAt(0,1.62,0)};
  update(0);
  return finish(B,{update,end:0})}

export function mount(el,kind,mode){
  const gl=document.createElement("canvas").getContext("webgl2")||document.createElement("canvas").getContext("webgl");if(!gl)return null;
  const c=kind==="car"?carScene(el,mode):kind==="alloc"?allocScene(el):personScene(el,mode);
  return c}
