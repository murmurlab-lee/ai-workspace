const {JOB_ID,PROJECT,HEIGHT_M,INITIAL_MODE,PLAN_GEO,PLAN_MODEL,PRESETS,PRESET_CAMERA,PRESET_CORRESPONDENCES,PRESET_BOUNDARY,PRESET_BOUNDARY_SMOOTH,PRESET_POINTS,PRESET_AREAS,DAYLIGHT_URL,PLAN_URL}=globalThis.ATELIER_LIGHTING;
let cam = PRESET_CAMERA ? {...PRESET_CAMERA}
        : {cx:PLAN_MODEL.poly.reduce((s,p)=>s+p[0],0)/PLAN_MODEL.poly.length,
           cy:PLAN_MODEL.poly.reduce((s,p)=>s+p[1],0)/PLAN_MODEL.poly.length-3.0,
           cz:1.6, yaw_deg:0, pitch_deg:10, f:1100, v0p:200};
let points = PRESET_POINTS.map(p=>({...p,type:p.code.split('-')[0]==='L3'?'灯带':p.type,
  emit_shape:p.seg?'line':(p.emit_shape==='ring'?'ring':'point')}));
let boundary = PRESET_BOUNDARY.map(p=>p.slice());
let areaSources = PRESET_AREAS.map(a=>({...a,nodes:(a.nodes||[]).map(p=>p.slice())}));
let areaDraft = null, selArea=-1, selAreaNode=-1;
let bClosed = PRESET_BOUNDARY.length>=3, boundarySmooth=!!PRESET_BOUNDARY_SMOOTH;
let selB=-1, selIdx=-1, curPreset=0, layoutChoice='auto', syncingFields=false;
let stripSeq=1+points.reduce((m,p)=>Math.max(m,/^S(\d+)$/.exec(p.seg_id||'')?.[1]||0),0);
let mode=INITIAL_MODE, corrMode=false, corrStage=0, corrDraft=null, correspondences=PRESET_CORRESPONDENCES.map(item=>({...item}));

const planImg=document.getElementById('planImg'), baseImg=document.getElementById('baseImg');
planImg.src=PLAN_URL;baseImg.src=DAYLIGHT_URL;
const planHit=document.getElementById('planHit'), ov=document.getElementById('overlay');
const planSvg=document.getElementById('planSvg'), bLayer=document.getElementById('bLayer');
document.getElementById('projName').textContent=PROJECT;

/* ---------- 坐标换算 ---------- */
function toImg(e,img){const r=img.getBoundingClientRect();
  return [(e.clientX-r.left)*img.naturalWidth/r.width,(e.clientY-r.top)*img.naturalHeight/r.height];}
function scaleF(img){const r=img.getBoundingClientRect();
  return [r.width/img.naturalWidth,r.height/img.naturalHeight];}
function planPxToWorld(px,py){return [(px-PLAN_GEO.margin)/PLAN_GEO.px_per_m,
  (PLAN_GEO.img_h-PLAN_GEO.margin-py)/PLAN_GEO.px_per_m];}
function worldToPlanPx(x,y){return [PLAN_GEO.margin+x*PLAN_GEO.px_per_m,
  PLAN_GEO.img_h-PLAN_GEO.margin-y*PLAN_GEO.px_per_m];}

/* ---------- 投影（与 camera_fit.py 完全一致） ---------- */
function proj(P){
  const th=cam.yaw_deg*Math.PI/180, ph=cam.pitch_deg*Math.PI/180, f=cam.f;
  const dx=P[0]-cam.cx,dy=P[1]-cam.cy,dz=P[2]-cam.cz;
  const fw=[Math.sin(th)*Math.cos(ph),Math.cos(th)*Math.cos(ph),Math.sin(ph)];
  const rt=[Math.cos(th),-Math.sin(th),0];
  const up=[-Math.sin(th)*Math.sin(ph),-Math.cos(th)*Math.sin(ph),Math.cos(ph)];
  const z=dx*fw[0]+dy*fw[1]+dz*fw[2];
  const u=baseImg.naturalWidth/2+f*(dx*rt[0]+dy*rt[1])/z;
  const v=cam.v0p-f*(dx*up[0]+dy*up[1]+dz*up[2])/z;
  return [u,v,z];
}

/* ---------- 横竖屏布局 ---------- */
function applyLayout(){
  const portrait=layoutChoice==='portrait'||
    (layoutChoice==='auto'&&window.innerHeight>window.innerWidth);
  document.documentElement.classList.toggle('portrait',portrait);
  document.getElementById('layoutBtn').textContent='布局：'+
    (layoutChoice==='auto'?(portrait?'自动·竖':'自动·横'):(portrait?'竖屏':'横屏'));
}
function cycleLayout(){
  layoutChoice=layoutChoice==='auto'?'portrait':layoutChoice==='portrait'?'landscape':'auto';
  applyLayout();render();
}

/* ---------- 模式 ---------- */
function setMode(m){
  if(mode==='lamp'&&m!=='lamp')applyToSel(false);
  mode=m;
  document.body.classList.toggle('cam',m==='camera');
  for(const [id,mm] of [['mC','camera'],['mB','boundary'],['mL','lamp']])
    document.getElementById(id).classList.toggle('on',m===mm);
  document.getElementById('paneCamera').classList.toggle('hidden',m!=='camera');
  document.getElementById('paneBoundary').classList.toggle('hidden',m!=='boundary');
  document.getElementById('paneLamp').classList.toggle('hidden',m!=='lamp');
  document.getElementById('stageHint').textContent=
    m==='camera'?'叠加网格贴合地面线即相机正确':m==='boundary'?'沿空间轮廓描边界':'单击放置灯具';
  render();
}

/* ---------- 样条与多边形 ---------- */
function catmull(pts,closed){const n=pts.length;if(n<2)return pts.slice();
  const P=i=>pts[closed?((i%n)+n)%n:Math.max(0,Math.min(n-1,i))];
  const out=[];const seg=closed?n:n-1;
  for(let i=0;i<seg;i++){const p0=P(i-1),p1=P(i),p2=P(i+1),p3=P(i+2);
    for(let t=0;t<1;t+=1/24){const t2=t*t,t3=t2*t;
      out.push([0.5*((2*p1[0])+(-p0[0]+p2[0])*t+(2*p0[0]-5*p1[0]+4*p2[0]-p3[0])*t2+(-p0[0]+3*p1[0]-3*p2[0]+p3[0])*t3),
        0.5*((2*p1[1])+(-p0[1]+p2[1])*t+(2*p0[1]-5*p1[1]+4*p2[1]-p3[1])*t2+(-p0[1]+3*p1[1]-3*p2[1]+p3[1])*t3)]);}}
  if(!closed)out.push(pts[n-1].slice());return out;}
function inPoly(x,y,poly){let c=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const xi=poly[i][0],yi=poly[i][1],xj=poly[j][0],yj=poly[j][1];
    if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi))c=!c;}return c;}
function area2(p){let s=0;for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];s+=a[0]*b[1]-b[0]*a[1];}return s;}
function areaPolygonIssue(p){
  if(p.length<3)return '至少需要 3 个顶点';
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const on=(q,a,b)=>Math.abs(cross(a,b,q))<1e-7&&Math.min(a[0],b[0])-1e-7<=q[0]&&q[0]<=Math.max(a[0],b[0])+1e-7&&Math.min(a[1],b[1])-1e-7<=q[1]&&q[1]<=Math.max(a[1],b[1])+1e-7;
  const hit=(a,b,c,d)=>{const o1=cross(a,b,c),o2=cross(a,b,d),o3=cross(c,d,a),o4=cross(c,d,b);
    return ((o1>0&&o2<0||o1<0&&o2>0)&&(o3>0&&o4<0||o3<0&&o4>0))||
      (Math.abs(o1)<1e-7&&on(c,a,b))||(Math.abs(o2)<1e-7&&on(d,a,b))||
      (Math.abs(o3)<1e-7&&on(a,c,d))||(Math.abs(o4)<1e-7&&on(b,c,d));};
  for(let i=0;i<p.length;i++)for(let j=i+1;j<p.length;j++){
    if(j===i+1||i===0&&j===p.length-1)continue;
    if(hit(p[i],p[(i+1)%p.length],p[j],p[(j+1)%p.length]))return '多边形存在自交或重叠边';
  }
  if(Math.abs(area2(p))<8)return '多边形面积过小';
  return null;
}
function nearestAreaEdge(p,x,y){
  let best={d:1e20,index:-1};
  for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length],dx=b[0]-a[0],dy=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/Math.max(dx*dx+dy*dy,1e-9)));
    const d=Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);if(d<best.d)best={d,index:i};}
  return best;
}
function isAreaPreset(p){return p&&p.mount==='area';}

/* ---------- 平面：相机标记 ---------- */
function planXY(e){const r=planImg.getBoundingClientRect();
  return [(e.clientX-r.left)*PLAN_GEO.img_w/r.width,(e.clientY-r.top)*PLAN_GEO.img_h/r.height];}
function dragEl(el,onMove){el.addEventListener('mousedown',e=>{e.stopPropagation();e.preventDefault();
  const mv=ev=>{onMove(ev);render();};
  const up=()=>{window.removeEventListener('mousemove',mv);window.removeEventListener('mouseup',up);};
  window.addEventListener('mousemove',mv);window.addEventListener('mouseup',up);});}
dragEl(document.getElementById('camDot'),e=>{const [px,py]=planXY(e);
  const w=planPxToWorld(px,py);cam.cx=w[0];cam.cy=w[1];});
dragEl(document.getElementById('camDir'),e=>{const [px,py]=planXY(e);
  const [ccx,ccy]=worldToPlanPx(cam.cx,cam.cy);
  cam.yaw_deg=Math.atan2(px-ccx,ccy-py)*180/Math.PI;});  // 屏上方向→世界朝向
planHit.addEventListener('mousedown',e=>{
  if(mode==='lamp'&&isAreaPreset(PRESETS[curPreset])&&document.getElementById('fSurface').value==='wall'){
    const [px,py]=planXY(e),w=planPxToWorld(px,py),hit=nearestAreaEdge(PLAN_MODEL.poly,w[0],w[1]);
    if(hit.index>=0){document.getElementById('fWallEdge').value=String(hit.index);applyAreaFields(false);render();}
    e.stopPropagation();return;
  }
  if(mode==='camera'&&corrMode&&corrStage===0){
    const [px,py]=planXY(e);corrDraft=planPxToWorld(px,py);corrStage=1;
    document.getElementById('corrInfo').textContent='平面点已记录，请在效果图上点同一位置';e.stopPropagation();}
});

/* ---------- 效果图：点击 ---------- */
ov.addEventListener('mousedown',e=>{
  if(e.button!==0)return;
  const [ix,iy]=toImg(e,baseImg);
  if(mode==='camera'&&corrMode&&corrStage===1){
    correspondences.push({plan:[corrDraft[0],corrDraft[1],0],px:[Math.round(ix),Math.round(iy)]});
    corrStage=0;corrDraft=null;
    document.getElementById('corrInfo').textContent=`已记录 ${correspondences.length} 对对应点`;
    render();return;}
  if(mode==='boundary'){if(bClosed)return;
    boundary.push([Math.round(ix),Math.round(iy)]);selB=boundary.length-1;render();}
  else if(mode==='lamp'){
    if(isAreaPreset(PRESETS[curPreset])){
      const a=ensureAreaDraft(),nodes=a.nodes,tol=12/scaleF(baseImg)[0];
      if(nodes.length>=3&&Math.hypot(ix-nodes[0][0],iy-nodes[0][1])<=tol){closeArea();return;}
      if(a.editing&&nodes.length>=3){
        const hit=nearestAreaEdge(nodes,ix,iy);
        if(hit.d<=tol){nodes.splice(hit.index+1,0,[Math.round(ix),Math.round(iy)]);selAreaNode=hit.index+1;}
        else{nodes.push([Math.round(ix),Math.round(iy)]);selAreaNode=nodes.length-1;}
      }else{nodes.push([Math.round(ix),Math.round(iy)]);selAreaNode=nodes.length-1;}
      render();return;
    }
    const p=PRESETS[curPreset];
    const pt={code:document.getElementById('fCode').value||p.code,type:p.type,
      mount:p.mount,x:Math.round(ix),y:Math.round(iy),plane:document.getElementById('fPlane').value,
      cct:+document.getElementById('fCct').value,beam:+document.getElementById('fBeam').value,
      watt:+document.getElementById('fWatt').value,seg:!!p.seg,
      emit_shape:p.seg?'line':(document.getElementById('fShape').value==='ring'?'ring':'point')};
    if(pt.emit_shape==='ring'){
      pt.ring_rx=Math.max(2,+document.getElementById('fRingRx').value||48);
      pt.ring_ry=Math.max(2,+document.getElementById('fRingRy').value||48);
    }
    if(pt.seg){
      const open=[...points].reverse().find(q=>q.seg&&q.code===pt.code&&q.seg_role==='start'&&
        !points.some(e=>e.seg_id===q.seg_id&&e.seg_role==='end'));
      if(open){pt.seg_id=open.seg_id;pt.seg_role='end';}
      else{pt.seg_id=`S${stripSeq++}`;pt.seg_role='start';}
    }
    if(p.mount==='pendant'||p.mount==='strip')pt.z=+document.getElementById('fDrop').value;
    if(p.mount==='wall')pt.z=1.8;
    points.push(pt);selIdx=points.length-1;render();}
});

/* ---------- 渲染 ---------- */
function svgNode(tag,attributes,text){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [name,value] of Object.entries(attributes))node.setAttribute(name,String(value));
  if(text!==undefined)node.textContent=text;
  return node;
}
function render(){
  if(!baseImg.naturalWidth||!planImg.naturalWidth)return;
  /* 平面视锥与相机标记 */
  const [fxp,fyp]=scaleF(planImg);
  planSvg.setAttribute('viewBox',`0 0 ${PLAN_GEO.img_w} ${PLAN_GEO.img_h}`);
  planSvg.setAttribute('width',PLAN_GEO.img_w*fxp);planSvg.setAttribute('height',PLAN_GEO.img_h*fyp);
  const [ccx,ccy]=worldToPlanPx(cam.cx,cam.cy);
  const th=cam.yaw_deg*Math.PI/180;
  const half=Math.atan(baseImg.naturalWidth/2/cam.f);
  const areaPlan=mode==='lamp'&&isAreaPreset(PRESETS[curPreset])&&document.getElementById('fSurface').value==='wall';
  document.body.classList.toggle('areaplan',areaPlan);
  document.getElementById('planTitle').textContent=areaPlan?
    '平面图 · 点击选择屏幕所在墙线':'平面图 · 打相机（拖蓝点定位置，拖白点定朝向）';
  const s=[];
  if(areaPlan){
    const selected=+document.getElementById('fWallEdge').value||0;
    PLAN_MODEL.poly.forEach((a,i)=>{const b=PLAN_MODEL.poly[(i+1)%PLAN_MODEL.poly.length];
      const pa=worldToPlanPx(a[0],a[1]),pb=worldToPlanPx(b[0],b[1]);
      s.push(svgNode('line',{x1:pa[0],y1:pa[1],x2:pb[0],y2:pb[1],stroke:i===selected?'#ff5014':'#8a8a86','stroke-width':i===selected?7:4,opacity:.95}));
      s.push(svgNode('text',{x:(pa[0]+pb[0])/2,y:(pa[1]+pb[1])/2-8,fill:i===selected?'#ff5014':'#f2f2f0','font-size':18,'text-anchor':'middle'},`墙${i+1}`));
    });
  }else{
    for(const a of [th-half,th,half+th]){
      const wx=cam.cx+Math.sin(a)*3.0,wy=cam.cy+Math.cos(a)*3.0;
      const [qx,qy]=worldToPlanPx(wx,wy);
      s.push(svgNode('line',{x1:ccx,y1:ccy,x2:qx,y2:qy,stroke:'#4aa8ff','stroke-width':2,opacity:.8}));
    }
  }
  planSvg.replaceChildren(...s);
  const dot=document.getElementById('camDot'),dir=document.getElementById('camDir');
  dot.style.display=mode==='camera'?'block':'none';dir.style.display=mode==='camera'?'block':'none';
  dot.style.left=(ccx*fxp)+'px';dot.style.top=(ccy*fyp)+'px';
  const dx=ccx+Math.sin(th)*60,dy=ccy-Math.cos(th)*60;
  dir.style.left=(dx*fxp)+'px';dir.style.top=(dy*fyp)+'px';

  /* 效果图叠加层 */
  const [fx,fy]=scaleF(baseImg);
  bLayer.setAttribute('viewBox',`0 0 ${baseImg.naturalWidth} ${baseImg.naturalHeight}`);
  bLayer.setAttribute('width',baseImg.naturalWidth*fx);bLayer.setAttribute('height',baseImg.naturalHeight*fy);
  const r=[];
  if(mode==='camera'){
    const poly=PLAN_MODEL.poly;
    const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);
    const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
    const lines=[];
    for(let x=Math.ceil(x0*2)/2;x<=x1;x+=0.5)lines.push([[x,y0,0],[x,y1,0]]);
    for(let y=Math.ceil(y0*2)/2;y<=y1;y+=0.5)lines.push([[x0,y,0],[x1,y,0]]);
    for(const seg of lines){
      const a=proj(seg[0]),b=proj(seg[1]);
      if(a[2]>0.1&&b[2]>0.1)
        r.push(svgNode('line',{x1:a[0],y1:a[1],x2:b[0],y2:b[1],stroke:'#4aa8ff','stroke-width':2,opacity:.55}));
    }
    const pp=poly.map(p=>proj([p[0],p[1],0]));
    if(pp.every(q=>q[2]>0.1))
      r.push(svgNode('polyline',{points:pp.map(q=>q[0].toFixed(1)+','+q[1].toFixed(1)).join(' '),fill:'none',stroke:'#ffd24a','stroke-width':3}));
    for(const name in PLAN_MODEL.furniture){const f=PLAN_MODEL.furniture[name];let q;
      if(f.corners)q=f.corners;else if(f.box)q=[[f.box[0][0],f.box[0][1]],[f.box[1][0],f.box[0][1]],
        [f.box[1][0],f.box[1][1]],[f.box[0][0],f.box[1][1]]];
      else{q=[];for(let a=0;a<6.28;a+=0.26)q.push([f.c[0]+f.r*Math.cos(a),f.c[1]+f.r*Math.sin(a)]);}
      const pq=q.map(p=>proj([p[0],p[1],0]));
      if(pq.every(z=>z[2]>0.1))
        r.push(svgNode('polyline',{points:pq.map(z=>z[0].toFixed(1)+','+z[1].toFixed(1)).join(' '),fill:'none',stroke:'#ffffff','stroke-width':2,opacity:.7}));
    }
  }
  if(mode==='lamp'){
    const segGroups={};
    points.forEach(p=>{if(p.seg&&p.seg_id)(segGroups[p.seg_id]||(segGroups[p.seg_id]=[])).push(p);});
    Object.values(segGroups).forEach(g=>{
      const a=g.find(p=>p.seg_role==='start'),b=g.find(p=>p.seg_role==='end');
      if(a&&b)r.push(svgNode('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:'#ff5014','stroke-width':4,'stroke-dasharray':'14 10',opacity:.95}));
    });
    points.filter(p=>!p.seg&&p.emit_shape==='ring').forEach(p=>{
      const rx=Math.max(2,p.ring_rx||48),ry=Math.max(2,p.ring_ry||p.ring_rx||48);
      r.push(svgNode('ellipse',{cx:p.x,cy:p.y,rx,ry,fill:'none',stroke:'#ff5014','stroke-width':4,opacity:.95}));
    });
    const drawAreas=areaSources.map((a,i)=>({a,selected:i===selArea,draft:false}));
    if(areaDraft)drawAreas.push({a:areaDraft,selected:true,draft:true});
    drawAreas.forEach(({a,selected,draft})=>{const n=a.nodes||[];if(n.length<2)return;
      const ps=n.map(p=>p.map(v=>v.toFixed(1)).join(',')).join(' ');
      if(!draft&&n.length>=3)r.push(svgNode('polygon',{points:ps,fill:'#ff5014','fill-opacity':selected ? 0.27 : 0.17,stroke:'#ff5014','stroke-width':selected?6:4,'stroke-linejoin':'round'}));
      else{r.push(svgNode('polyline',{points:ps,fill:'none',stroke:'#ff5014','stroke-width':4,'stroke-dasharray':'14 10'}));
        if(n.length>=3)r.push(svgNode('line',{x1:n[n.length-1][0],y1:n[n.length-1][1],x2:n[0][0],y2:n[0][1],stroke:'#ff5014','stroke-width':3,'stroke-dasharray':'10 10',opacity:.65}));}
      const cx=n.reduce((s,p)=>s+p[0],0)/n.length,cy=n.reduce((s,p)=>s+p[1],0)/n.length;
      r.push(svgNode('text',{x:cx,y:cy,fill:'#fff',stroke:'#111','stroke-width':5,'paint-order':'stroke','font-size':24,'font-weight':700,'text-anchor':'middle'},`${a.code||'L12'}${draft?' · 绘制中':''}`));
    });
  }
  if(boundary.length>=2&&mode!=='camera'){
    const sp=boundarySmooth?catmull(boundary,bClosed):
      (bClosed?[...boundary,boundary[0]]:boundary);
    const ps=sp.map(p=>p.map(v=>v.toFixed(1)).join(',')).join(' ');
    r.push(svgNode('polyline',{points:ps,fill:'none',stroke:'#ffffff','stroke-width':9,'stroke-linejoin':'round',opacity:.8}));
    r.push(svgNode('polyline',{points:ps,fill:'none',stroke:'#d0453a','stroke-width':4,'stroke-dasharray':'18 12','stroke-linejoin':'round'}));
  }
  bLayer.replaceChildren(...r);

  /* 标记点 */
  ov.querySelectorAll('.mk,.bn,.corr,.an').forEach(n=>n.remove());
  planHit.querySelectorAll('.corr').forEach(n=>n.remove());
  if(mode==='boundary')boundary.forEach((p,i)=>{
    const n=document.createElement('div');n.className='bn';
    n.style.left=(p[0]*fx)+'px';n.style.top=(p[1]*fy)+'px';
    if(i===selB)n.style.background='var(--accent)';
    n.addEventListener('mousedown',e=>{e.stopPropagation();selB=i;
      const mv=ev=>{const [ix,iy]=toImg(ev,baseImg);boundary[i]=[Math.round(ix),Math.round(iy)];render();};
      const up=()=>{window.removeEventListener('mousemove',mv);window.removeEventListener('mouseup',up);};
      window.addEventListener('mousemove',mv);window.addEventListener('mouseup',up);});
    ov.appendChild(n);});
  const editArea=areaDraft||(selArea>=0?areaSources[selArea]:null);
  if(mode==='lamp'&&editArea)editArea.nodes.forEach((p,i)=>{
    const n=document.createElement('div');n.className='an'+(i===selAreaNode?' sel':'');
    n.style.left=(p[0]*fx)+'px';n.style.top=(p[1]*fy)+'px';
    n.addEventListener('mousedown',e=>{e.stopPropagation();e.preventDefault();selAreaNode=i;render();
      let moved=false;const sx=e.clientX,sy=e.clientY;
      const mv=ev=>{if(Math.hypot(ev.clientX-sx,ev.clientY-sy)>2)moved=true;
        const [ix,iy]=toImg(ev,baseImg);editArea.nodes[i]=[Math.round(ix),Math.round(iy)];render();};
      const up=()=>{window.removeEventListener('mousemove',mv);window.removeEventListener('mouseup',up);
        if(!moved&&areaDraft&&editArea===areaDraft&&i===0&&editArea.nodes.length>=3)closeArea();};
      window.addEventListener('mousemove',mv);window.addEventListener('mouseup',up);});
    ov.appendChild(n);});
  const usePoly=bClosed&&boundary.length>=3;
  points.forEach((p,i)=>{
    const out=usePoly&&!inPoly(p.x,p.y,boundary);
    const m=document.createElement('div');
    m.className='mk'+(p.seg?' seg':'')+(p.proposed?' prop':'')+(i===selIdx?' sel':'')+(out?' out':'');
    m.style.left=(p.x*fx)+'px';m.style.top=(p.y*fy)+'px';
    const marker=document.createElement('i'),label=document.createElement('em');label.textContent=String(p.code);m.append(marker,label);
    m.addEventListener('mousedown',e=>{e.stopPropagation();selectPoint(i);
      const mv=ev=>{const [ix,iy]=toImg(ev,baseImg);p.x=Math.round(ix);p.y=Math.round(iy);render();};
      const up=()=>{window.removeEventListener('mousemove',mv);window.removeEventListener('mouseup',up);};
      window.addEventListener('mousemove',mv);window.addEventListener('mouseup',up);});
    ov.appendChild(m);});
  correspondences.forEach((c,i)=>{
    const a=document.createElement('div');a.className='corr';a.textContent=i+1;
    const [px,py]=worldToPlanPx(c.plan[0],c.plan[1]);
    a.style.left=(px*fxp)+'px';a.style.top=(py*fyp)+'px';planHit.appendChild(a);
    const b=document.createElement('div');b.className='corr';b.textContent=i+1;
    b.style.left=(c.px[0]*fx)+'px';b.style.top=(c.px[1]*fy)+'px';ov.appendChild(b);});
  document.getElementById('bInfo').textContent=
    `边界节点 ${boundary.length} 个 · ${bClosed?'已闭合':'未闭合，请继续加点'} · ${boundarySmooth?'样条':'直线'}`;
  document.getElementById('curveBtn').textContent=`连接：${boundarySmooth?'样条':'直线'}`;
  document.getElementById('dataInfo').textContent=
    `当前：边界 ${boundary.length} 节点 · 灯具 ${points.length} 点 · 面光源 ${areaSources.length} 组`+
    (areaDraft?' · 1 个面绘制中':'')+
    (points.some(p=>p.proposed)?`（含建议 ${points.filter(p=>p.proposed).length} 点）`:'');
  document.getElementById('areaInfo').textContent=areaDraft?
    `正在绘制 ${areaDraft.code||'L12'}：${areaDraft.nodes.length} 个顶点；点击首点或按钮闭合。`:
    selArea>=0?`已选 ${areaSources[selArea].code||'L12'}：${areaSources[selArea].nodes.length} 个顶点，可拖动微调。`:
    '选择 L12 后，在效果图上逐点描绘；至少 3 点，点击首点或“闭合面光源”完成。';
  renderList();
}

/* ---------- 发光形态 ---------- */
function setShapeField(shape,isSeg){
  const f=document.getElementById('fShape');
  f.querySelector('option[value="line"]').disabled=!isSeg;
  f.value=isSeg?'line':(shape==='ring'?'ring':'point');
  document.getElementById('ringSize').classList.toggle('hidden',f.value!=='ring');
}

/* ---------- 灯具面板 ---------- */
const grid=document.getElementById('presetGrid');
function markPreset(i){grid.querySelectorAll('button').forEach((x,j)=>x.classList.toggle('on',i===j));}
function updatePanelMode(){
  const area=isAreaPreset(PRESETS[curPreset]);
  document.getElementById('pointFields').classList.toggle('hidden',area);
  document.getElementById('areaFields').classList.toggle('hidden',!area);
  updateAreaFieldVisibility();
}
function updateAreaFieldVisibility(){
  const wall=document.getElementById('fSurface').value==='wall';
  document.getElementById('areaCeilingOpts').classList.toggle('hidden',wall);
  document.getElementById('areaWallOpts').classList.toggle('hidden',!wall);
  const density=document.getElementById('fPowerMode').value==='density';
  document.getElementById('areaTotalOpts').classList.toggle('hidden',density);
  document.getElementById('areaDensityOpts').classList.toggle('hidden',!density);
}
PRESETS.forEach((p,i)=>{
  const b=document.createElement('button');
  b.append(document.createTextNode(`${p.code} ${p.type}`));
  const detail=document.createElement('small');detail.textContent=`${p.cct}K · ${isAreaPreset(p)?`${p.watt}W/面或${p.watt_per_m2}W/㎡`:`${p.beam}° · ${p.watt}W`}`;b.appendChild(detail);
  b.onclick=()=>{if(areaDraft){alert('请先闭合或重画当前面光源，再切换灯具类型');return;}
    applyToSel(false);applyAreaFields(false);selIdx=-1;selArea=-1;selAreaNode=-1;curPreset=i;syncingFields=true;
    markPreset(i);
    document.getElementById('fCode').value=p.code;
    document.getElementById('fCct').value=p.cct;
    document.getElementById('fBeam').value=p.beam;
    document.getElementById('fWatt').value=p.watt;
    document.getElementById('fPlane').value=p.plane;
    document.getElementById('fRingRx').value=p.ring_rx||48;
    document.getElementById('fRingRy').value=p.ring_ry||p.ring_rx||48;
    setShapeField(p.seg?'line':(p.emit_shape||'point'),!!p.seg);
    if(p.mount==='pendant'){document.getElementById('fDrop').value=(HEIGHT_M-(p.default_drop||1.2)).toFixed(2);
      document.getElementById('vDrop').textContent=document.getElementById('fDrop').value;}
    if(p.mount==='strip'){document.getElementById('fDrop').value=(p.default_z||HEIGHT_M).toFixed(2);
      document.getElementById('vDrop').textContent=document.getElementById('fDrop').value;}
    if(isAreaPreset(p)){
      document.getElementById('fAreaCode').value=p.code;
      document.getElementById('fAreaCct').value=p.cct;
      document.getElementById('fSurface').value=p.surface||'ceiling';
      document.getElementById('fAreaZ').value=p.default_z||HEIGHT_M;
      document.getElementById('fAreaCenterZ').value='';
      document.getElementById('fPowerMode').value=p.power_mode||'total';
      document.getElementById('fAreaWatt').value=p.watt;
      document.getElementById('fAreaDensity').value=p.watt_per_m2||100;
      document.getElementById('fWallEdge').value='0';
    }
    updatePanelMode();syncingFields=false;render();};
  grid.appendChild(b);});
document.getElementById('fDrop').value=(HEIGHT_M-1.2).toFixed(2);
document.getElementById('vDrop').textContent=(HEIGHT_M-1.2).toFixed(2);
document.getElementById('fDrop').addEventListener('input',e=>
  document.getElementById('vDrop').textContent=e.target.value);
function selectPoint(i){
  if(areaDraft){alert('请先闭合当前面光源');return;}
  if(selIdx!==i)applyToSel(false);applyAreaFields(false);
  selIdx=i;selArea=-1;selAreaNode=-1;
  const prefix=points[i].code.split('-')[0],pi=PRESETS.findIndex(p=>p.code===prefix&&!isAreaPreset(p));
  if(pi>=0){curPreset=pi;markPreset(pi);updatePanelMode();}
  loadSelToFields();render();
}
function loadSelToFields(){const p=points[selIdx];if(!p)return;
  syncingFields=true;
  document.getElementById('fCode').value=p.code.split('-')[0];
  document.getElementById('fCct').value=p.cct;document.getElementById('fBeam').value=p.beam;
  document.getElementById('fWatt').value=p.watt;document.getElementById('fPlane').value=p.plane;
  document.getElementById('fRingRx').value=p.ring_rx||48;
  document.getElementById('fRingRy').value=p.ring_ry||p.ring_rx||48;
  setShapeField(p.seg?'line':(p.emit_shape||'point'),!!p.seg);
  if(p.z){document.getElementById('fDrop').value=p.z;document.getElementById('vDrop').textContent=p.z;}
  else if(p.mount==='strip'){document.getElementById('fDrop').value=HEIGHT_M;
    document.getElementById('vDrop').textContent=HEIGHT_M;}
  syncingFields=false;
}
function applyToSel(showAlert=true){const p=points[selIdx];
  if(!p){if(showAlert)alert('请先点选一个灯具点');return false;}
  if(syncingFields)return false;
  const oldPrefix=p.code.split('-')[0];
  p.code=document.getElementById('fCode').value||p.code;
  const prefix=p.code.split('-')[0],np=PRESETS.find(q=>q.code===prefix);
  if(np&&prefix!==oldPrefix){p.type=np.type;p.mount=np.mount;p.seg=!!np.seg;}
  p.cct=+document.getElementById('fCct').value;p.beam=+document.getElementById('fBeam').value;
  p.watt=+document.getElementById('fWatt').value;p.plane=document.getElementById('fPlane').value;
  p.emit_shape=p.seg?'line':(document.getElementById('fShape').value==='ring'?'ring':'point');
  if(p.emit_shape==='ring'){
    p.ring_rx=Math.max(2,+document.getElementById('fRingRx').value||48);
    p.ring_ry=Math.max(2,+document.getElementById('fRingRy').value||48);
  }
  if(p.mount==='pendant'||p.mount==='wall'||p.mount==='strip')p.z=+document.getElementById('fDrop').value;
  if(p.mount==='strip'&&p.seg_id){
    const mate=points.find(q=>q!==p&&q.seg_id===p.seg_id);
    if(mate)mate.z=p.z;  // 同一段灯带在安装高度编辑时保持同一 z
  }
  render();return true;
}
for(const id of ['fCode','fCct','fBeam','fWatt','fDrop','fRingRx','fRingRy'])
  document.getElementById(id).addEventListener('input',()=>{if(selIdx>=0)applyToSel(false);});
document.getElementById('fPlane').addEventListener('change',()=>{if(selIdx>=0)applyToSel(false);});
document.getElementById('fShape').addEventListener('change',()=>{
  document.getElementById('ringSize').classList.toggle('hidden',document.getElementById('fShape').value!=='ring');
  if(selIdx>=0)applyToSel(false);
});

/* ---------- 面光源 ---------- */
function rebuildWallEdges(){
  const sel=document.getElementById('fWallEdge');
  sel.replaceChildren(...PLAN_MODEL.poly.map((a,i)=>{const b=PLAN_MODEL.poly[(i+1)%PLAN_MODEL.poly.length];
    return new Option(`墙${i+1}：(${a[0]}, ${a[1]}) → (${b[0]}, ${b[1]})`,String(i));}));
}
function ensureAreaDraft(){
  if(!areaDraft){
    applyToSel(false);selIdx=-1;selArea=-1;selAreaNode=-1;
    areaDraft={code:document.getElementById('fAreaCode').value||'L12',type:'面光源',mount:'area',emit_shape:'area',
      surface:document.getElementById('fSurface').value,nodes:[],proposed:false};
    applyAreaFields(false);
  }
  return areaDraft;
}
function applyAreaFields(showAlert=false){
  const a=areaDraft||(selArea>=0?areaSources[selArea]:null);
  if(!a||syncingFields)return false;
  a.code=document.getElementById('fAreaCode').value||'L12';a.type='面光源';a.mount='area';a.emit_shape='area';
  a.surface=document.getElementById('fSurface').value;
  a.cct=+document.getElementById('fAreaCct').value||3000;
  a.z=+document.getElementById('fAreaZ').value||HEIGHT_M;
  a.wall_edge=+document.getElementById('fWallEdge').value||0;
  const cz=document.getElementById('fAreaCenterZ').value;a.center_z=cz===''?null:+cz;
  a.power_mode=document.getElementById('fPowerMode').value;
  a.watt=+document.getElementById('fAreaWatt').value||30;
  a.watt_per_m2=+document.getElementById('fAreaDensity').value||100;
  if(!showAlert)render();return true;
}
function loadAreaToFields(a){
  syncingFields=true;
  document.getElementById('fAreaCode').value=a.code||'L12';
  document.getElementById('fAreaCct').value=a.cct||3000;
  document.getElementById('fSurface').value=a.surface||'ceiling';
  document.getElementById('fAreaZ').value=a.z||HEIGHT_M;
  document.getElementById('fWallEdge').value=String(a.wall_edge||0);
  document.getElementById('fAreaCenterZ').value=a.center_z==null?'':a.center_z;
  document.getElementById('fPowerMode').value=a.power_mode||'total';
  document.getElementById('fAreaWatt').value=a.watt||30;
  document.getElementById('fAreaDensity').value=a.watt_per_m2||100;
  updateAreaFieldVisibility();syncingFields=false;
}
function selectArea(i){
  if(areaDraft){alert('请先闭合当前面光源');return;}
  applyToSel(false);applyAreaFields(false);selIdx=-1;selArea=i;selAreaNode=-1;
  const ai=PRESETS.findIndex(p=>isAreaPreset(p)&&p.code===areaSources[i].code.split('-')[0]);
  curPreset=ai>=0?ai:PRESETS.findIndex(isAreaPreset);markPreset(curPreset);updatePanelMode();
  loadAreaToFields(areaSources[i]);render();
}
function closeArea(){
  if(!areaDraft){alert('请先在效果图上绘制面光源');return;}
  applyAreaFields(false);const n=areaDraft.nodes;
  const issue=areaPolygonIssue(n);
  if(issue||new Set(n.map(p=>p.join(','))).size!==n.length){alert(issue||'存在重复顶点');return;}
  delete areaDraft.editing;areaSources.push(areaDraft);areaDraft=null;selArea=areaSources.length-1;selAreaNode=-1;
  loadAreaToFields(areaSources[selArea]);render();
}
function reopenArea(){
  if(areaDraft){alert('当前面光源已在编辑中');return;}
  if(selArea<0||!areaSources[selArea]){alert('请先在清单中选择要编辑的面光源');return;}
  areaDraft=areaSources.splice(selArea,1)[0];areaDraft.editing=true;selArea=-1;selAreaNode=-1;render();
}
function redrawArea(){
  const a=areaDraft||(selArea>=0?areaSources[selArea]:null);if(!a){alert('没有可重画的面光源');return;}
  if(!confirm('清除当前面的全部顶点并重画？'))return;
  if(!areaDraft){areaDraft=areaSources.splice(selArea,1)[0];selArea=-1;}
  areaDraft.nodes=[];areaDraft.editing=false;selAreaNode=-1;render();
}
for(const id of ['fAreaCode','fAreaCct','fAreaZ','fAreaCenterZ','fAreaWatt','fAreaDensity'])
  document.getElementById(id).addEventListener('input',()=>applyAreaFields(false));
for(const id of ['fSurface','fPowerMode','fWallEdge'])document.getElementById(id).addEventListener('change',()=>{
  updateAreaFieldVisibility();applyAreaFields(false);render();});

/* ---------- 相机滑块 ---------- */
function bindSlider(id,vid,get,set){const el=document.getElementById(id);
  el.value=get();document.getElementById(vid).textContent=get();
  el.addEventListener('input',()=>{set(+el.value);document.getElementById(vid).textContent=el.value;render();});}
bindSlider('cF','vF',()=>cam.f,v=>cam.f=v);
bindSlider('cP','vP',()=>cam.pitch_deg,v=>cam.pitch_deg=v);
bindSlider('cZ','vZ',()=>cam.cz,v=>cam.cz=v);
bindSlider('cV0','vV',()=>cam.v0p,v=>cam.v0p=v);
function syncCamSliders(){for(const [id,vid,k] of [['cF','vF','f'],['cP','vP','pitch_deg'],
  ['cZ','vZ','cz'],['cV0','vV','v0p']]){document.getElementById(id).value=cam[k];
  document.getElementById(vid).textContent=cam[k];}}

/* ---------- 对应点 ---------- */
function toggleCorr(){corrMode=!corrMode;corrStage=0;
  document.getElementById('corrBtn').classList.toggle('on',corrMode);
  document.getElementById('corrInfo').textContent=corrMode?
    '先点平面图上的特征点（如柜角），再点效果图同一位置。Z 默认地面 0m。':'对应点模式已关闭';}
function clearCorr(){correspondences=[];corrStage=0;
  document.getElementById('corrInfo').textContent='已清空';render();}

/* ---------- 清单与边界 ---------- */
function renderList(){const list=document.getElementById('list');list.replaceChildren();
  const usePoly=bClosed&&boundary.length>=3;
  if(!points.length&&!areaSources.length){
    const empty=document.createElement('div');empty.className='hint';empty.style.padding='20px';
    empty.textContent=areaDraft?'面光源正在绘制，闭合后会出现在清单。':'暂无灯具或面光源。请检查 AI 预填，或在效果图上添加。';list.appendChild(empty);
  }
  const appendRow=(selected,area,code,description,coordinates,select,remove)=>{
    const row=document.createElement('div');row.className=`pt${area?' area':''}${selected?' sel':''}`;row.addEventListener('click',select);
    const codeNode=document.createElement('b');codeNode.textContent=String(code);
    const descriptionNode=document.createElement('span');descriptionNode.textContent=description;
    const coordinateNode=document.createElement('span');coordinateNode.className='xy';coordinateNode.textContent=coordinates;
    const del=document.createElement('button');del.type='button';del.className='del';del.textContent='×';del.setAttribute('aria-label','删除此项');
    del.addEventListener('click',event=>{event.stopPropagation();remove();});
    row.append(codeNode,descriptionNode,coordinateNode,del);list.appendChild(row);
  };
  areaSources.forEach((a,i)=>{const n=a.nodes,cx=n.reduce((s,p)=>s+p[0],0)/n.length,cy=n.reduce((s,p)=>s+p[1],0)/n.length;
    const out=usePoly&&!inPoly(cx,cy,boundary);
    appendRow(i===selArea,true,a.code||'L12',`面光源（${a.surface==='wall'?'屏幕':'软膜'}${out?'，外':''}）`,`${n.length} 顶点`,()=>selectArea(i),()=>delArea(i));});
  points.forEach((p,i)=>{const out=usePoly&&!inPoly(p.x,p.y,boundary);
    appendRow(i===selIdx,false,p.code,`${p.type}${p.seg?`（${p.seg_role==='end'?'终点':'起点'}）`:''}${p.proposed?'（建议）':''}${out?'（外）':''}`,`${p.x},${p.y}`,()=>selectPoint(i),()=>delPt(i));});
  document.getElementById('count').textContent=`共 ${points.length} 点灯位 + ${areaSources.length} 组面光源${areaDraft?'（另 1 组绘制中）':''}`;}
function delArea(i){areaSources.splice(i,1);selArea=-1;selAreaNode=-1;render();}
function delPt(i){const removed=points[i];points.splice(i,1);
  if(removed?.seg_id){const mate=points.find(q=>q.seg_id===removed.seg_id);if(mate)mate.seg_role='start';}
  selIdx=-1;render();}
window.addEventListener('keydown',e=>{
  if(document.activeElement.tagName==='INPUT')return;
  if(e.key==='Delete'||e.key==='Backspace'){
    if(mode==='boundary'&&selB>=0){boundary.splice(selB,1);selB=-1;render();}
    else if(mode==='lamp'&&(areaDraft||selArea>=0)){
      const a=areaDraft||areaSources[selArea];
      if(selAreaNode>=0){if(!areaDraft&&a.nodes.length<=3){alert('闭合面光源至少保留 3 个顶点');return;}
        a.nodes.splice(selAreaNode,1);selAreaNode=-1;render();}
      else if(areaDraft){areaDraft=null;render();}
      else delArea(selArea);
    }
    else if(selIdx>=0)delPt(selIdx);}});
function clearAll(){if((points.length||areaSources.length||areaDraft)&&confirm('清空全部灯具点位和面光源？')){
  points=[];areaSources=[];areaDraft=null;selIdx=-1;selArea=-1;selAreaNode=-1;stripSeq=1;render();}}
function closeBoundary(){if(boundary.length>=3){bClosed=true;render();}else alert('至少 3 个节点');}
function reopenBoundary(){bClosed=false;render();}
function toggleBoundarySmooth(){boundarySmooth=!boundarySmooth;render();}
function clearBoundary(){if(confirm('清除边界并重画？')){boundary=[];bClosed=false;selB=-1;render();}}

/* ---------- 导入导出 ---------- */
document.getElementById('jsonIn').addEventListener('change',e=>{
  const f=e.target.files[0];if(!f)return;
  const rd=new FileReader();
  rd.onload=()=>{try{const d=JSON.parse(rd.result);
    const sx=baseImg.naturalWidth/(d.width||baseImg.naturalWidth),
          sy=baseImg.naturalHeight/(d.height||baseImg.naturalHeight);
    points=(d.points||[]).map(p=>({...p,x:Math.round(p.x*sx),y:Math.round(p.y*sy),
      type:p.code.split('-')[0]==='L3'?'灯带':p.type,
      emit_shape:p.seg?'line':(p.emit_shape==='ring'?'ring':'point'),
      ...(p.ring_rx?{ring_rx:Math.max(2,p.ring_rx*sx)}:{}),
      ...(p.ring_ry?{ring_ry:Math.max(2,p.ring_ry*sy)}:{})}));
    areaSources=(d.area_sources||[]).map(a=>({...a,nodes:(a.nodes||[]).map(p=>[Math.round(p[0]*sx),Math.round(p[1]*sy)])}));
    areaDraft=null;selArea=-1;selAreaNode=-1;
    stripSeq=1+points.reduce((m,p)=>Math.max(m,/^S(\d+)$/.exec(p.seg_id||'')?.[1]||0),0);
    if(d.boundary){boundary=(d.boundary.nodes||[]).map(p=>[Math.round(p[0]*sx),Math.round(p[1]*sy)]);
      bClosed=!!d.boundary.closed;boundarySmooth=!!d.boundary.smooth;}
    if(d.camera){cam={...d.camera};syncCamSliders();}
    correspondences=d.correspondences||[];
    selIdx=-1;selB=-1;render();
  }catch(err){alert('JSON 解析失败');}};
  rd.readAsText(f);});
function exportJSON(){
  if(window.parent!==window&&mode!==INITIAL_MODE){alert('请切回当前待确认阶段，再保存并继续');return;}
  if(areaDraft){alert('仍有未闭合的面光源，请先闭合或清除后再保存');return;}
  applyToSel(false);applyAreaFields(false);
  for(let i=0;i<areaSources.length;i++){
    const n=areaSources[i].nodes,issue=areaPolygonIssue(n);
    if(issue||new Set(n.map(p=>p.join(','))).size!==n.length){
      selectArea(i);alert(`第 ${i+1} 组面光源：${issue||'存在重复顶点'}，请修正后再保存`);return;
    }
  }
  const data={project:PROJECT,image:'base.png',width:baseImg.naturalWidth,height:baseImg.naturalHeight,
    height_m:HEIGHT_M,camera:{...cam},correspondences,
    boundary:{closed:bClosed,smooth:boundarySmooth,nodes:boundary},exported:new Date().toISOString(),points,
    area_sources:areaSources};
  if(window.parent!==window){parent.postMessage({type:'atelier:lighting:confirm',jobId:JOB_ID,stage:mode,annotation:data},'*');return;}
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  a.href=url;a.download=`灯光标注_${PROJECT}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),0);
}

planImg.onload=()=>{PLAN_GEO.img_w=planImg.naturalWidth;PLAN_GEO.img_h=planImg.naturalHeight;render();};
baseImg.onload=render;
window.addEventListener('resize',()=>{applyLayout();render();});
for(const [id,handler] of [
  ['mC',()=>setMode('camera')],['mB',()=>setMode('boundary')],['mL',()=>setMode('lamp')],['layoutBtn',cycleLayout],
  ['jsonImport',()=>document.getElementById('jsonIn').click()],['corrBtn',toggleCorr],['corrClear',clearCorr],
  ['boundaryClose',closeBoundary],['boundaryReopen',reopenBoundary],['boundaryClear',clearBoundary],['curveBtn',toggleBoundarySmooth],
  ['pointApply',()=>applyToSel()],['areaClose',closeArea],['areaReopen',reopenArea],['areaRedraw',redrawArea],
  ['exportBtn',exportJSON],['clearAllBtn',clearAll],
])document.getElementById(id).addEventListener('click',handler);
setShapeField(PRESETS[0].seg?'line':(PRESETS[0].emit_shape||'point'),!!PRESETS[0].seg);
rebuildWallEdges();
document.getElementById('fAreaZ').max=HEIGHT_M;document.getElementById('fAreaZ').value=HEIGHT_M;
document.getElementById('fAreaCenterZ').max=HEIGHT_M;
markPreset(0);setMode(INITIAL_MODE);
applyLayout();
render();

