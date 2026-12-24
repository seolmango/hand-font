import * as store from './store.js';

const $ = q => document.querySelector(q);
const COL=[[205,212,222],[214,60,40],[24,108,196],[34,138,70]];
let tab='pen';
function show(t){tab=t;for(const s of document.querySelectorAll('main>section'))s.hidden=s.id!==t;for(const b of document.querySelectorAll('nav button'))b.setAttribute('aria-selected',b.dataset.t===t);if(!L)return;if(t==='pen')open_(cur);else flush()}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>show(b.dataset.t));
// 쓰기
let L,cur=0,mode='write',pens=[],ln=null,penSeen=false,live=null,note='';
const pad=$('#pad'),px=pad.getContext('2d'),INK='#1d2433',ROLE=['','초성','중성','종성'],HG=0xAC00;
const css=i=>`rgb(${COL[i]})`,chars=()=>[...L.lines[cur].text.replaceAll(' ','')],hasFinal=c=>(c.charCodeAt(0)-HG)%28>0;
const btn=(t,f,c='')=>{const b=document.createElement('button');b.textContent=t;b.className=c;b.onclick=f;return b};
async function list(){const first=!L;L=store.list();if(first){const n=L.lines.findIndex(l=>l.state!=='done');cur=Math.max(0,n)}strip();fontUI();keepUI();if(first)await open_(cur)}
const isMath=l=>!!l.group&&l.group!==L.plain;let mathOpen=false;
function strip(){const all=L.lines.map((l,i)=>[l,i]),pick=f=>all.filter(([l])=>f(l)),count=a=>`${a.filter(([l])=>l.state==='done'||l.group&&l.state!=='none').length}/${a.length}`,span=t=>{const h=document.createElement('span');h.textContent=t;return h};
const key=([l,i],k)=>{const b=btn(l.group?[...l.text].slice(0,3).join(''):k+1,()=>open_(i),l.group?'sym'+(l.state==='none'?'':' done'):l.state==='none'?'':l.state);b.setAttribute('aria-current',i===cur);b.title=l.text;b.setAttribute('aria-label',`${l.text}, ${{none:'아직 안 씀',check:l.group?'일부 씀':'확인 필요',done:'완료'}[l.state]}`);return b},row=(t,a)=>[span(`${t} ${count(a)}`),...a.map(key)];
const m=pick(isMath),d=document.createElement('details'),sum=document.createElement('summary'),box=document.createElement('div');sum.textContent=`수식 폰트용 기호 (Word 수식 폰트를 만들 때만) ${count(m)}`;d.open=mathOpen||isMath(L.lines[cur]);d.ontoggle=()=>mathOpen=d.open;box.append(...[...new Set(m.map(([l])=>l.group))].flatMap(g=>row(g,m.filter(([l])=>l.group===g))));d.append(sum,box);
$('#strip').replaceChildren(...row('꼭 써야 하는 문장',pick(l=>l.core&&l.kind==='line')),...row('영문, 숫자, 기호',pick(l=>l.core&&l.kind==='grid')),...row('더 쓰면 자연스러워지는 문장 (선택)',pick(l=>!l.core&&l.kind==='line')),...row('일반 기호 (선택)',pick(l=>l.group===L.plain)),d)}
// 쓰는 대로 저장한다. 칸에 쓴 글자는 바로 폰트에 쓰이고, 문장은 나누기 전까지 '쓰던 글씨'로 남는다.
let dirty=false,turn=0,timer=0,saving=Promise.resolve();
function touch(){dirty=true;clearTimeout(timer);timer=setTimeout(flush,600)}
function flush(){clearTimeout(timer);if(!dirty||mode!=='write')return saving;dirty=false;const{id,kind}=L.lines[cur],p=pens.map(round),w=pad.W,h=pad.H,c=kind==='grid'?cells():null;
return saving=saving.then(async()=>{if(!c)return store.putDraft(id,p.length?{strokes:p,w}:null);const r=p.length?await store.write(id,p,w,h,c):await store.clear(id);if(L.lines[cur].id===id)ln=r||null;await list()}).catch(e=>{note=e.message;ui()})}
addEventListener('visibilitychange',()=>{if(document.hidden&&L)flush()});
async function open_(i){const me=++turn;await flush();if(me!==turn)return;cur=i;pens=[];ln=store.get(L.lines[i].id);note='';mode='write';if(pad.closest('section').hidden)return;const l=L.lines[i],d=store.getDraft(l.id);if(ln&&l.kind==='line'&&!d)mode='check';fit();if(d){const k=pad.W/d.w;pens=d.strokes.map(s=>s.map(p=>[p[0]*k,p[1]*k,p[2]]))}else if(ln&&l.kind==='grid')regrid();paintPad();strip();ui()}
// 화면 폭이 바뀌면 칸 배치가 달라지므로 획을 원래 칸으로 옮긴다
function regrid(){const c=cells();pens=ln.atoms.map((a,n)=>{const[k]=ln.lab[n]||[0],[x,y,w,h]=ln.cells[k],[X,Y,W,H]=c[k];return a.map(p=>[X+(p[0]-x)*W/w,Y+(p[1]-y)*H/h,p[2]])})}
function cells(){const n=[...L.lines[cur].text].length,c=Math.max(3,Math.min(n,Math.floor(pad.W/92))),w=pad.W/c,h=Math.min(w*1.05,120),t=L.lines[cur].core?30:36;return[...Array(n).keys()].map(i=>[i%c*w+3,(i/c|0)*(h+t+2)+t,w-6,h])}
function fit(){if(!L||pad.closest('section').hidden)return;const l=L.lines[cur],w=pad.parentElement.clientWidth;pad.W=w;let h=Math.max(170,Math.min(260,w*.24));if(l.kind==='grid'){const c=cells().at(-1);h=c[1]+c[3]+6}else if(mode==='check'&&ln){const y=ln.atoms.flat().map(p=>p[1]);pad.Y=Math.min(...y)-8;h=(Math.max(...y)-pad.Y+8)*w/ln.w}pad.H=h;const d=devicePixelRatio||1;pad.width=w*d;pad.height=h*d;pad.style.height=h+'px';px.setTransform(d,0,0,d,0,0);paintPad()}
let fitted=0;addEventListener('resize',()=>{if(!L||innerWidth===fitted)return;fitted=innerWidth;open_(cur)});
function stroke(c,a,col,w,k=1,ox=0,oy=0){c.strokeStyle=c.fillStyle=col;c.lineCap=c.lineJoin='round';c.lineWidth=w;c.beginPath();if(a.length<2){c.arc((a[0][0]-ox)*k,(a[0][1]-oy)*k,w/2,0,7);c.fill();return}a.forEach((p,i)=>c[i?'lineTo':'moveTo']((p[0]-ox)*k,(p[1]-oy)*k));c.stroke()}
function boxes(){const b={};ln.atoms.forEach((a,n)=>{const l=ln.lab[n];if(!l)return;const q=b[l[0]]??=[1e9,1e9,-1e9,-1e9];for(const[x,y]of a){q[0]=Math.min(q[0],x);q[1]=Math.min(q[1],y);q[2]=Math.max(q[2],x);q[3]=Math.max(q[3],y)}});return b}
function paintPad(){px.clearRect(0,0,pad.W,pad.H);const l=L.lines[cur];if(l.kind==='grid'){px.font=l.core?'16px "Malgun Gothic",sans-serif':'26px guide,"Malgun Gothic","Segoe UI Symbol",sans-serif';[...l.text].forEach((c,i)=>{const[x,y,w,h]=cells()[i];px.strokeStyle='#c9d6e6';px.lineWidth=1;px.strokeRect(x,y,w,h);px.fillStyle='#5b6577';px.fillText(c,x+2,y-(l.core?6:9));if(!'ㅋㅎㅠㅜㅇㄴ'.includes(c)){px.strokeStyle='#e3eaf3';px.beginPath();px.moveTo(x,y+h*.72);px.lineTo(x+w,y+h*.72);px.stroke()}})}
if(mode==='check'){const k=pad.W/ln.w;ln.atoms.forEach((a,n)=>stroke(px,a,ln.lab[n]?css(ln.lab[n][1]):'#c5ccd6',3,k,0,pad.Y))}else pens.forEach(s=>stroke(px,s,INK,3))}
function ui(){const l=L.lines[cur],bar=[],flags=mode==='check'?ln.flag.filter(Boolean).length:0;$('#prompt').textContent=l.kind==='grid'?'칸에 한 글자씩 쓰세요':l.text;
$('#hint').textContent=note||(l.kind==='grid'?(l.core?ln&&!ln.ok?'아직 빈 칸이 있습니다. ':'':'선택 사항입니다. 쓰고 싶은 칸만 쓰면 되고, 빈 칸은 만들 수 있는 것만 쓰신 다른 글자로 채웁니다. ')+'가로선이 글자의 밑줄 위치입니다. g, y처럼 내려가는 글자는 선 아래로 쓰세요. 칸 위의 ×를 누르면 그 칸만 지우고 다시 쓸 수 있습니다. 쓰는 대로 저장됩니다.':mode==='write'?'평소처럼 이어서 쓰세요. 붙여 써도 됩니다.':ln.ok?'확인을 마친 문장입니다. 글자를 누르면 고칠 수 있습니다.':flags?`색이 자모와 맞는지 보세요. 표시된 ${flags}글자는 잘못 나뉘었을 수 있습니다.`:'색이 자모와 맞는지 보세요. 틀린 글자는 눌러서 고칠 수 있습니다.');
wipes();$('#tiles').replaceChildren(...(mode==='check'?tiles():[]));
if(mode==='write'){bar.push(btn(l.kind==='grid'?'다음':'다 썼어요',send,'main big'),btn('한 획 지우기',()=>{pens.pop();touch();paintPad();ui()},'big'),btn('모두 지우기',()=>{pens=[];touch();paintPad();ui()},'big'));bar.forEach(b=>b.disabled=!pens.length);if(ln&&l.kind==='line')bar.push(btn('다시 쓰기 취소',async()=>{dirty=false;await saving;await store.putDraft(l.id,null);open_(cur)},'big'))}
else bar.push(btn(ln.ok?'다음 문장':'맞아요, 다음',okNext,'main big'),btn('문장 다시 쓰기',()=>{mode='write';pens=[];note='';fit();ui()},'big'));
if(mode==='check'){const k=document.createElement('span');k.className='key sub';k.innerHTML='<span><i style="background:var(--i)"></i>초성</span><span><i style="background:var(--m)"></i>중성</span><span><i style="background:var(--f)"></i>종성</span>';bar.push(k)}$('#bar').replaceChildren(...bar)}
// 쓴 칸마다 그 칸만 지우는 단추를 칸 오른쪽 위에 둔다
function wipes(){const l=L.lines[cur],grid=l.kind==='grid'&&mode==='write',c=grid?cells():[],text=[...l.text],full=grid?[...new Set(pens.map(s=>store.cellOf(s,c)))].sort((a,b)=>a-b):[];
$('#wipes').replaceChildren(...full.map(k=>{const[x,y,w]=c[k],t=l.core?30:36,b=btn('×',()=>{const now=cells();pens=pens.filter(s=>store.cellOf(s,now)!==k);touch();paintPad();ui()});b.title=`${text[k]} 칸 지우기`;b.setAttribute('aria-label',b.title);b.style.cssText=`left:${x+w-44}px;top:${y-t}px;width:44px;height:${t}px`;return b}))}
const fail=e=>{note=e.message;ui()};
const round=s=>s.map(p=>[+p[0].toFixed(2),+p[1].toFixed(2),+p[2].toFixed(3)]);
async function send(){const l=L.lines[cur],b=$('#bar').firstChild;b.disabled=true;if(l.kind==='grid'){await flush();if(!note)await next();return}clearTimeout(timer);dirty=false;try{await saving;ln=await store.write(l.id,pens.map(round),pad.W,pad.H,null);note='';mode='check';pens=[];await list();fit();ui()}catch(e){touch();fail(e)}}
async function next(){const n=L.lines.length;for(let d=1;d<=n;d++){const i=(cur+d)%n,l=L.lines[i];if(l.state!=='done'&&(l.core||!L.lines[cur].core&&l.kind===L.lines[cur].kind&&isMath(l)===isMath(L.lines[cur])&&i>cur)){await open_(i);scrollTo(0,0);return}}show('font')}
async function okNext(){try{if(!ln.ok){await store.edit(ln.id,ln,true);await list()}await next()}catch(e){fail(e)}}
// 펜 입력: 펜을 한 번이라도 쓰면 손바닥 터치는 무시한다
function draws(cv,target,done){let s=null,id=null;const at=e=>{const r=cv.getBoundingClientRect();return[(e.clientX-r.left)*(cv.W/r.width),(e.clientY-r.top)*(cv.H/r.height),e.pointerType==='pen'&&e.pressure?e.pressure:.5]};
cv.addEventListener('pointerdown',e=>{if(!target()||s||e.button)return;if(e.pointerType==='pen')penSeen=true;else if(penSeen&&e.pointerType==='touch')return;e.preventDefault();cv.setPointerCapture(e.pointerId);id=e.pointerId;s=[at(e)];target().push(s);done()});
cv.addEventListener('pointermove',e=>{if(!s||e.pointerId!==id)return;const q=e.getCoalescedEvents?.()||[];for(const p of q.length?q:[e])s.push(at(p));done()});
const end=e=>{if(e.pointerId===id){s=null;id=null;done(true)}};cv.addEventListener('pointerup',end);cv.addEventListener('pointercancel',end);for(const t of['touchstart','touchmove'])cv.addEventListener(t,e=>{if(target())e.preventDefault()},{passive:false})}
draws(pad,()=>mode==='write'?pens:null,end=>{if(end)touch();else dirty=true;paintPad();if(end){note='';ui()}else if(pens.length===1)[...$('#bar').children].forEach(b=>b.disabled=false)});
pad.addEventListener('click',e=>{if(mode!=='check')return;const r=pad.getBoundingClientRect(),k=ln.w/r.width,x=(e.clientX-r.left)*k,y=(e.clientY-r.top)*k+pad.Y,h=near(ln.atoms,x,y,1e9);if(h&&ln.lab[h[0]])zoom(ln.lab[h[0]][0])});
function near(at,x,y,max){let b=null,m=max;at.forEach((a,n)=>{for(let i=0;i<a.length;i++){const p=a[i],q=a[Math.max(0,i-1)],dx=q[0]-p[0],dy=q[1]-p[1],t=Math.max(0,Math.min(1,((x-p[0])*dx+(y-p[1])*dy)/(dx*dx+dy*dy||1))),d=Math.hypot(x-p[0]-t*dx,y-p[1]-t*dy);if(d<m){m=d;b=[n,i]}}});return b}
// 확인용: 글자를 하나씩 떼어 크게 보여 준다
function tiles(){const b=boxes(),D=devicePixelRatio||1,s=92/ln.em,ys=Object.values(b),hh=Math.max(...ys.map(q=>q[3]-q[1])),out=[];let k=-1;
for(const c of L.lines[cur].text){if(c===' '){const g=document.createElement('i');g.className='gap';out.push(g);continue}const i=++k,q=b[i],w=q?Math.max(64,(q[2]-q[0])*s+16):64,h=hh*s+14,t=btn('',()=>zoom(i),ln.flag[i]?'flag':''),n=document.createElement('span'),v=document.createElement('canvas'),x=v.getContext('2d');
n.textContent=c;v.width=w*D;v.height=h*D;v.style.width=w+'px';v.style.height=h+'px';x.scale(D,D);if(q){const ox=(q[0]+q[2])/2-w/2/s,oy=(q[1]+q[3])/2-h/2/s;ln.atoms.forEach((a,m)=>{if(ln.lab[m]?.[0]===i)stroke(x,a,css(ln.lab[m][1]),5,s,ox,oy)})}t.append(n,v);t.setAttribute('aria-label',`${c} 고치기`);out.push(t)}return out}
// 글자 하나 고치기
const zc=$('#zc'),zx=zc.getContext('2d');let Z=null;
function zoom(k){const c=chars()[k];Z={k,c,tool:1,hist:[],atoms:ln.atoms.slice(),src:ln.src.slice(),lab:ln.lab.map(l=>l&&l.slice()),pens:null};const b=boxes()[k]||[0,0,ln.w,ln.h];zc.W=560;zc.H=380;const d=devicePixelRatio||1;zc.width=560*d;zc.height=380*d;zc.style.aspectRatio='560/380';zx.setTransform(d,0,0,d,0,0);const w=b[2]-b[0],h=b[3]-b[1];Z.s=Math.min(560/(w+ln.em*2.2),380/(h*1.35+10));Z.x=(b[0]+b[2])/2-280/Z.s;Z.y=(b[1]+b[3])/2-190/Z.s;zui();$('#ze').showModal()}
const apart=n=>{const l=Z.lab[n];return l&&l[0]!==Z.k?(l[0]<Z.k?-1:1)*.4*ln.em:0},spread=()=>Z.atoms.map((a,n)=>{const d=apart(n);return d?a.map(p=>[p[0]+d,p[1],p[2]]):a});
function zui(msg){const re=!!Z.pens;$('#zt').textContent=`‘${Z.c}’ ${re?'다시 쓰기':'고치기'}`;$('#zh').textContent=msg||(re?`‘${Z.c}’ 한 글자를 크게 쓰세요. 문장 속 크기로 맞춰 넣습니다.`:'도구를 고르고 획을 누르세요. 회색은 옆 글자의 획이고, 잘 보이게 조금 떼어 놓았습니다. 한 획에 두 자모가 섞였으면 자르기로 나눈 뒤 바꾸세요.');
const T=[[1,'초성'],[2,'중성'],...(hasFinal(Z.c)?[[3,'종성']]:[]),...(Z.k?[['p','앞 글자로']]:[]),...(Z.k<chars().length-1?[['n','뒤 글자로']]:[]),['c','자르기'],['x','지우기']];
$('#zb').replaceChildren(...(re?[]:T.map(([v,t])=>{const b=btn(t,()=>{Z.tool=v;zui()});if(v>0)b.style.color=css(v);b.setAttribute('aria-pressed',Z.tool===v);return b})));
const undo=btn('되돌리기',()=>{if(re)Z.pens.pop();else Object.assign(Z,Z.hist.pop());zui()});undo.disabled=re?!Z.pens.length:!Z.hist.length;
$('#zf').replaceChildren(...(re?[btn('이걸로 바꾸기',zre,'main'),undo,btn('그만두기',()=>{Z.pens=null;zui()})]:[btn('적용',zok,'main'),undo,btn('이 글자 다시 쓰기',()=>{Z.pens=[];zui()}),btn('닫기',()=>$('#ze').close())]));zpaint()}
function zpaint(){zx.clearRect(0,0,560,380);if(Z.pens){Z.pens.forEach(s=>stroke(zx,s,INK,6));return}spread().forEach((a,n)=>{const l=Z.lab[n],mine=l&&l[0]===Z.k;stroke(zx,a,mine?css(l[1]):l?'#c5ccd6':'#ecdcd2',mine?7:5,Z.s,Z.x,Z.y)});zx.fillStyle='#fff';Z.atoms.forEach((a,n)=>{if(Z.lab[n]?.[0]!==Z.k)return;for(const p of[a[0],a.at(-1)]){zx.beginPath();zx.arc((p[0]-Z.x)*Z.s,(p[1]-Z.y)*Z.s,2.2,0,7);zx.fill()}})}
draws(zc,()=>Z?.pens,()=>{zpaint();[...$('#zf').children].forEach(b=>b.disabled=false)});
zc.addEventListener('click',e=>{if(!Z||Z.pens)return;const r=zc.getBoundingClientRect(),x=(e.clientX-r.left)*560/r.width/Z.s+Z.x,y=(e.clientY-r.top)*380/r.height/Z.s+Z.y,h=near(spread(),x,y,24/Z.s);if(!h)return;const[n,i]=h,a=Z.atoms[n];const keep={atoms:Z.atoms.slice(),src:Z.src.slice(),lab:Z.lab.slice()};
if(Z.tool==='c'){if(i<1||i>a.length-2)return zui('획의 가운데 쪽을 눌러야 나눌 수 있습니다.');Z.atoms.splice(n,1,a.slice(0,i+1),a.slice(i));Z.src.splice(n,0,Z.src[n]);Z.lab.splice(n,0,Z.lab[n]&&Z.lab[n].slice())}
else if(Z.tool==='x')Z.lab[n]=null;else if(Z.tool==='p')Z.lab[n]=[Z.k-1,hasFinal(chars()[Z.k-1])?3:2];else if(Z.tool==='n')Z.lab[n]=[Z.k+1,1];else Z.lab[n]=[Z.k,Z.tool];
Z.hist.push(keep);zui()});
const after=async r=>{ln=r;$('#ze').close();note='';await list();fit();ui()};
async function zok(){try{await after(await store.edit(ln.id,Z,false,Z.k))}catch(e){zui(e.message)}}
async function zre(){try{await after(await store.rewrite(ln.id,Z.k,Z.pens.map(round)))}catch(e){zui(e.message)}}
// 폰트
let face,shown,mface,mshown;const INFO=['name','name_en','version','designer','copyright','license','description'];
const told=j=>j.state==='error'?'만들지 못했습니다: '+j.error:j.state==='running'?'만드는 중입니다.':j.state==='done'?`${j.count.toLocaleString()}자, ${j.size<1e6?Math.ceil(j.size/1024)+'KB':(j.size/1048576).toFixed(1)+'MB'}`+(j.fresh?'':' · 이후에 글씨가 바뀌었으니 다시 만들어 주세요.'):'';
function mathUI(){const j=L.math;$('#mbuild').disabled=j.state==='running'||!L.letters;$('#mttf').hidden=j.state!=='done';
$('#minfo').textContent=!L.letters?'영문과 숫자 칸을 먼저 써 주세요.':told(j)+(j.state==='done'?` · 수식용 기호 ${L.lines.filter(isMath).reduce((n,l)=>n+[...l.text].length,0)}자 가운데 ${j.wrote||0}자를 직접 쓰셨습니다.`+(j.made?` 아직 쓰지 않은 ${[...j.made].join(' ')} 등은 쓰신 다른 글자로 짜 맞췄습니다.`:''):'');
if(j.state==='done'&&mshown!==j.at){mshown=j.at;const f=new FontFace('minemath',store.mathBytes().slice().buffer);f.load().then(()=>{if(mface)document.fonts.delete(mface);document.fonts.add(mface=f);$('#mtry').hidden=false}).catch(()=>$('#minfo').textContent='폰트 미리보기를 불러오지 못했습니다.')}}
function fontUI(){const j=L.font,core=L.lines.filter(l=>l.kind==='line'&&l.core),left=core.filter(l=>l.state!=='done').length,any=L.paper&&$('#paper').checked||L.lines.some(l=>l.state==='done'||l.kind==='grid'&&l.state==='check');
$('#ready').textContent=!any?'아직 쓴 글씨가 없습니다.':!L.miss.length&&!L.misschars?'한글 11,172자와 영문, 숫자, 기호를 모두 만들 수 있습니다.':L.paper&&$('#paper').checked?`꼭 써야 하는 문장이 ${left}개 남았습니다. 지금 만들면 모자란 부분은 종이에 쓴 글씨로 채웁니다.`:`꼭 써야 하는 문장이 ${left}개 남았습니다. 지금 만들면 일부 글자가 빠집니다.`+(L.miss.length?` 아직 없는 자모: ${L.miss.slice(0,12).join(', ')}${L.miss.length>12?' 등':''}.`:'')+(L.misschars?` 아직 없는 글자: ${L.misschars}`:'');
$('#paper').hidden=$('#paperl').hidden=!L.paper;$('#prog').hidden=j.state!=='running';$('#prog').value=j.progress;$('#build').disabled=j.state==='running'||!any;$('#ttf').hidden=j.state!=='done';
$('#finfo').textContent=told(j);mathUI();
if(j.state==='done'&&shown!==j.at){shown=j.at;const f=new FontFace('mine',store.fontBytes().slice().buffer);f.load().then(()=>{if(face)document.fonts.delete(face);document.fonts.add(face=f);$('#trybox').hidden=false}).catch(()=>$('#finfo').textContent='폰트 미리보기를 불러오지 못했습니다.')}}
const opts=async()=>{await store.setOpts({width:+$('#width').value,paper:$('#paper').checked});await list()};$('#width').onchange=$('#paper').onchange=opts;
$('#tsize').oninput=e=>$('#try').style.fontSize=e.target.value+'px';
const make=(kind,at)=>async()=>{const info={};for(const k of INFO)info[k]=$('#i-'+k).value;try{await store.build(kind,info,list)}catch(e){$(at).textContent=e.message;return}await list()};$('#build').onclick=make('font','#finfo');$('#mbuild').onclick=make('math','#minfo');
function save(data,name,type){const a=document.createElement('a'),u=URL.createObjectURL(new Blob([data],{type}));a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000)}
$('#ttf').onclick=()=>save(store.fontBytes(),L.font.name.replace(/\s+/g,'_')+'.ttf','font/ttf');
$('#mttf').onclick=()=>save(store.mathBytes(),L.math.name.replace(/\s+/g,'_')+'.ttf','font/ttf');
// 보관
function keepUI(){const n=L.lines.filter(l=>l.state!=='none').length,p=L.paper;$('#kinfo').textContent=n||p?`지금 있는 글씨: 화면에 쓴 ${n}줄${p?`, 종이에 쓴 ${p}자`:''}. `+(L.exported?`마지막으로 내보낸 날: ${new Date(L.exported).toLocaleDateString('ko-KR')}`:'아직 내보낸 적이 없습니다.'):'아직 쓴 글씨가 없습니다.';$('#export').disabled=!n&&!p}
function form(){$('#width').value=L.opts.width;$('#paper').checked=L.opts.paper;for(const k of INFO)$('#i-'+k).value=L.info[k];fontUI()}
$('#export').onclick=async()=>{save(await store.backup(),`내손글씨-${new Date().toLocaleDateString('sv')}.json`,'application/json');await list();$('#kmsg').textContent='내보냈습니다. 내려받은 파일을 안전한 곳에 두세요.'};
$('#import').onclick=()=>$('#file').click();
$('#file').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;try{const d=store.readBackup(await f.text()),same=d.lines.filter(l=>store.get(l.id)||store.getDraft(l.id)).length+(d.paper&&L.paper?1:0);if(same&&!confirm('이미 있는 글씨와 겹치는 부분이 있습니다. 파일의 글씨로 바꿀까요?'))return;await store.restore(d);L=null;await list();form();$('#kmsg').textContent=`불러왔습니다: 화면에 쓴 ${d.lines.length}줄${d.paper?`, 종이에 쓴 ${d.paper.letters.length}자`:''}`}catch(err){$('#kmsg').textContent=err.message}};
$('#wipe').onclick=async()=>{if(!confirm('이 브라우저에 있는 글씨와 폰트를 모두 지울까요? 되돌릴 수 없습니다.'))return;await store.wipe();location.reload()};

show('pen');
document.fonts.load('26px guide','√').then(()=>{if(L)paintPad()}).catch(()=>{});
try{await store.open();await list();form()}catch(e){$('#prompt').textContent='글씨를 저장할 수 없습니다';$('#hint').textContent='이 브라우저가 저장 공간을 막아 두었습니다. 사생활 보호 모드라면 일반 창에서 열어 주세요. ('+e.message+')'}
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
