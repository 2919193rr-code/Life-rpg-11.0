import{initDB,getState,putState,putQueue,getQueue}from'./storage.js';
import{defaultState,uid,dayKey}from'./models.js';
import{syncState}from'./sync.js';
let state,selectedDay=new Date().getDay(),dragProject=null,dragNode=null;
let syncInFlight=false,autoSyncTimer=null,periodicSyncTimer=null,lastSuccessfulSyncAt=0;
const $=id=>document.getElementById(id),clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),parse=s=>new Date(s+'T00:00:00');
const days=(a,b=dayKey())=>Math.max(0,Math.floor((parse(b)-parse(a))/86400000));
const fmtPct=v=>{v=+v||0;const d=Math.abs(v)>0&&Math.abs(v)<.01?3:2;return v.toLocaleString('ru-RU',{minimumFractionDigits:d,maximumFractionDigits:d})+'%'};
const fmtD=v=>(+v||0).toFixed(3).replace(/0+$/,'').replace(/\.$/,'')||'0',money=v=>(+v||0).toLocaleString('ru-RU')+' ₽';
const esc=x=>String(x??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m])),mk=(id,d=dayKey())=>d+'|'+id;
function bdays(a,b=dayKey()){let d=parse(a),e=parse(b),n=0;while(d<e){d.setDate(d.getDate()+1);if(![0,6].includes(d.getDay()))n++}return n}
const elapsed=(p,a)=>p.weekdays?bdays(a):days(a);
function find(nodes,id){for(const n of nodes){if(n.id===id)return n;const f=find(n.children||[],id);if(f)return f}return null}
function locateArray(nodes,id){for(const n of nodes){if(n.id===id)return nodes;const a=locateArray(n.children||[],id);if(a)return a}return null}
async function moveProject(id,dir){const i=state.projects.findIndex(x=>x.id===id);if(i<0)return;const group=state.projects[i].group;let j=i+dir;while(j>=0&&j<state.projects.length&&state.projects[j].group!==group)j+=dir;if(j<0||j>=state.projects.length)return;[state.projects[i],state.projects[j]]=[state.projects[j],state.projects[i]];await save('move-project')}
async function moveNode(pid,nid,dir){const p=state.projects.find(x=>x.id===pid),arr=locateArray(p?.children||[],nid);if(!arr)return;const i=arr.findIndex(x=>x.id===nid),j=i+dir;if(j<0||j>=arr.length)return;[arr[i],arr[j]]=[arr[j],arr[i]];await save('move-node')}
function leaf(n){const k=n.daily==='daily'?mk(n.id):n.id;if(n.type==='check')return state.marks[k]?100:0;return clamp((state.values[k]||0)/(+n.target||1)*100,0,100)}
function nprog(n){if((n.children||[]).length){const t=n.children.reduce((s,c)=>s+(+c.weight||1),0)||1;return n.children.reduce((s,c)=>s+nprog(c)*(+c.weight||1)/t,0)}return leaf(n)}
function sportPlanToday(){return state.sportPlan[new Date().getDay()]||null}
function sportTodayProgress(){const plan=sportPlanToday();if(!plan||!plan.ex.length)return 0;const marks=state.workoutMarks[dayKey()]||{};let total=0,done=0;plan.ex.forEach(e=>{const target=(+e.sets||1)*(+e.reps||1);total+=target;done+=Math.min(target,marks[e.id]||0)});return total?done/total*100:0}
function raw(p){if(p.name==='Спорт')return sportTodayProgress();if((p.children||[]).length){const t=p.children.reduce((s,c)=>s+(+c.weight||1),0)||1;return p.children.reduce((s,c)=>s+nprog(c)*(+c.weight||1)/t,0)}if(p.type==='check')return state.marks[mk(p.id)]?100:0;if(p.type==='percent')return clamp(+p.current||0,0,100);return clamp((+p.current||0)/(+p.target||1)*100,0,100)}
const loss=p=>elapsed(p,p.created)*(+p.natural||0)+Math.max(0,elapsed(p,p.last)-(+p.grace||0))*(+p.idle||0);
const eff=p=>clamp(raw(p)-loss(p),0,100),contrib=p=>eff(p)*(+p.weight||0)/100,overall=()=>state.projects.reduce((s,p)=>s+contrib(p),0);
function nodeMoney(n){if((n.children||[]).length)return n.children.reduce((s,c)=>s+nodeMoney(c),0);const k=n.daily==='daily'?mk(n.id):n.id;return n.type==='money'?(state.values[k]||0):0}
function budgetUsed(p){if((p.children||[]).length)return p.children.reduce((s,n)=>s+nodeMoney(n),0);return p.type==='money'?+p.current||0:0}
function log(label,delta,pid=null,kind='progress'){state.logs.unshift({id:uid(),date:dayKey(),time:new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),label,delta,projectId:pid,kind});state.logs=state.logs.slice(0,2000)}
function snap(){const d=dayKey(),x={date:d,score:overall(),projects:Object.fromEntries(state.projects.map(p=>[p.id,eff(p)]))},i=state.snapshots.findIndex(s=>s.date===d);i>=0?state.snapshots[i]=x:state.snapshots.push(x)}
async function save(r){
 state.updatedAt=new Date().toISOString();snap();
 state.sync={...(state.sync||{}),dirty:true};
 await putState(state);
 await putQueue({id:uid(),at:state.updatedAt,reason:r});
 render();await syncBadge();
 scheduleAutoSync(1200);
}
function migrate(){state.expenseCategories??=defaultState().expenseCategories;state.workoutMarks??={};state.sync??={};state.sync.url||='https://xghlsmidalmnxsvcsrqz.supabase.co';state.sync.key||='sb_publishable_QtOxp5e4EDSvNio5zcAxmQ_SiO6r5uh';state.sync.user||='Kot';state.sync.dirty??=false;state.projects.forEach((p,i)=>{p.color??=['#4b8edb','#4fa06d','#e9573f','#8f63c7','#d88a2d','#2865c7'][i%6];p.budget??=(p.type==='money'?p.target:0);const walk=ns=>ns.forEach((n,j)=>{n.color??=p.color;n.budget??=(n.type==='money'?n.target:0);walk(n.children||[])});walk(p.children||[])});Object.values(state.sportPlan||{}).forEach(plan=>plan.ex.forEach(e=>e.id??=uid()))}
async function performSync(options={}){
 const manual=!!options.manual,mode=options.mode||'auto';
 if(syncInFlight)return null;
 if(!navigator.onLine){setSync('offline');return null}
 if(document.visibilityState==='hidden'&&!manual)return null;
 syncInFlight=true;
 try{
  const result=await syncState(state,setSync,{mode});
  if(result?.state&&result.changed){
   state={...defaultState(),...result.state};migrate();
   await putState(state);render();
  }
  await syncBadge();
  return result;
 }finally{syncInFlight=false}
}
function scheduleAutoSync(delay=1000){
 if(autoSyncTimer)clearTimeout(autoSyncTimer);
 if(!navigator.onLine)return;
 autoSyncTimer=setTimeout(()=>performSync(),delay);
}
function startPeriodicSync(){
 if(periodicSyncTimer)clearInterval(periodicSyncTimer);
 periodicSyncTimer=setInterval(()=>{
  if(navigator.onLine&&document.visibilityState==='visible')performSync();
 },60000);
}
function render(){$('overallScore').textContent=fmtPct(overall());renderProjects();renderSport();renderExpenses();renderReports();fillReportProjects()}
function renderProjects(){$('projectsRoot').innerHTML=[['life','Прогресс всего'],['business','Прогресс бизнеса']].map(([g,t])=>`<div class="section"><h2>${t}</h2>${state.projects.filter(p=>p.group===g).map(card).join('')}</div>`).join('')}
function card(p){const used=budgetUsed(p),budget=+p.budget||(+p.target||0),left=Math.max(0,budget-used),has=(p.children||[]).length,done=!!state.marks[mk(p.id)],sport=p.name==='Спорт';return `<div class="project" draggable="true" data-project="${p.id}" style="--project-color:${p.color||'#ff5a0a'}"><div class="top"><div class="reorder-controls"><span class="drag" title="Перетащить">☰</span><button class="move-btn" data-move-project="${p.id}|-1" title="Выше">↑</button><button class="move-btn" data-move-project="${p.id}|1" title="Ниже">↓</button></div><div class="grow"><div class="name">${esc(p.name)}</div><div class="muted">Вес ${fmtPct(p.weight)} · износ −${fmtD(p.natural)}%/день · после ${p.grace} дн. −${fmtD(p.idle)}%/день</div></div><div class="pct">${fmtPct(eff(p))}</div></div><div class="bar"><div class="fill" style="width:${eff(p)}%"></div></div>${budget?`<div class="finance"><div>Всего нужно<b>${money(budget)}</b></div><div>Вложено<b>${money(used)}</b></div><div>Осталось<b>${money(left)}</b></div></div>`:''}<div class="info">${p.type==='money'&&!has?`1 000 ₽ = +${fmtPct(1000/(+p.target||1)*(+p.weight||0))}<br>`:''}Списано износом: ${fmtPct(loss(p))}</div>${sport?todayWorkoutHtml(p):''}${children(p,p.children||[],0)}<div class="actions">${has||sport?`<button class="btn soft" data-add-node="${p.id}">+ подпроект</button>`:`<button class="btn ${done?'done':p.group==='business'?'blue':'orange'}" data-action="${p.id}">${done?'Сегодня отмечено — снять':p.type==='check'?'Отметить сегодня':p.type==='money'?'+ сумма':'+1'}</button>`}<button class="btn soft" data-edit="${p.id}">Изменить</button><button class="btn red" data-del="${p.id}">Удалить</button></div></div>`}
function children(p,nodes,level){if(!nodes.length)return'';return `<div class="${level?'nested':'subs'}">${nodes.map(n=>{const k=n.daily==='daily'?mk(n.id):n.id,v=state.values[k]||0,ch=!!state.marks[k],bud=+n.budget||0,used=nodeMoney(n);return `<div class="subrow" draggable="true" data-node="${p.id}|${n.id}"><span class="reorder-controls node-order"><span class="drag" title="Перетащить">⋮⋮</span><button class="move-btn" data-move-node="${p.id}|${n.id}|-1">↑</button><button class="move-btn" data-move-node="${p.id}|${n.id}|1">↓</button></span><span style="width:10px;height:36px;border-radius:8px;background:${n.color||p.color}"></span><div class="grow"><b>${esc(n.name)}</b><div class="muted">${n.daily==='daily'?'Ежедневный':'Накопительный'} · вес ${n.weight} · ${fmtPct(nprog(n))}${bud?` · ${money(used)} / ${money(bud)}`:''}</div></div>${n.type==='check'?`<button class="btn soft ${ch?'done':''}" data-toggle="${p.id}|${n.id}">${ch?'✓ Снять':'Отметить'}</button>`:`<div class="counter"><button class="minus" data-change="${p.id}|${n.id}|-1">−</button><b>${v}</b><button class="plus" data-change="${p.id}|${n.id}|1">+</button></div>`}${level<2?`<button class="btn soft" data-child="${p.id}|${n.id}">+ уровень</button>`:''}</div>${children(p,n.children||[],level+1)}`}).join('')}</div>`}
function todayWorkoutHtml(){const plan=sportPlanToday();if(!plan)return `<div class="today-workout"><b>Сегодня тренировки нет</b></div>`;const marks=state.workoutMarks[dayKey()]||{};return `<div class="today-workout"><b>Сегодня: ${esc(plan.title)}</b>${plan.ex.map(e=>{const target=e.sets*e.reps,val=marks[e.id]||0;return `<div class="subrow"><div class="grow">${esc(e.name)} <span class="muted">${e.sets}×${e.reps}</span></div><div class="counter"><button class="minus" data-workout="${e.id}|-1">−</button><b>${val}/${target}</b><button class="plus" data-workout="${e.id}|1">+</button></div></div>`}).join('')}</div>`}
async function action(id){const p=state.projects.find(x=>x.id===id),before=contrib(p);if(p.type==='check'){state.marks[mk(id)]=!state.marks[mk(id)]}else if(p.type==='money'){const v=prompt('Введите сумму. Для уменьшения — отрицательное число.','1000');if(v===null)return;p.current=Math.max(0,(+p.current||0)+(+v||0))}else p.current=Math.max(0,(+p.current||0)+1);p.last=dayKey();log(p.name,contrib(p)-before,p.id);await save('project-action')}
async function toggle(pid,nid){const p=state.projects.find(x=>x.id===pid),n=find(p.children,nid),k=n.daily==='daily'?mk(n.id):n.id,b=contrib(p);state.marks[k]=!state.marks[k];p.last=dayKey();log(`${p.name}: ${n.name}`,contrib(p)-b,p.id);await save('toggle-node')}
async function change(pid,nid,d){const p=state.projects.find(x=>x.id===pid),n=find(p.children,nid),k=n.daily==='daily'?mk(n.id):n.id,b=contrib(p);let step=1;if(n.type==='money'){const x=prompt(d>0?'Сколько добавить?':'Сколько вычесть?','1000');if(x===null)return;step=+x||0}state.values[k]=Math.max(0,(state.values[k]||0)+(d>0?step:-step));p.last=dayKey();log(`${p.name}: ${n.name}`,contrib(p)-b,p.id);await save('change-node')}
async function workout(id,d){const p=state.projects.find(x=>x.name==='Спорт'),plan=sportPlanToday(),e=plan?.ex.find(x=>x.id===id);if(!p||!e)return;const b=contrib(p);state.workoutMarks[dayKey()]??={};const target=e.sets*e.reps;state.workoutMarks[dayKey()][id]=clamp((state.workoutMarks[dayKey()][id]||0)+d,0,target);p.last=dayKey();log(`Спорт: ${e.name}`,contrib(p)-b,p.id,'workout');await save('workout')}
function renderSport(){$('weekTabs').innerHTML=['Вс','Пн','Вт','Ср','Чт','Пт','Сб'].map((n,i)=>`<button class="day ${i===selectedDay?'active':''}" data-day="${i}">${n}</button>`).join('');const p=state.sportPlan[selectedDay];$('sportEditor').innerHTML=p?`<div class="workout"><div class="top"><div><div class="name">${esc(p.title)}</div></div><button id="editWorkout" class="btn soft">Изменить</button></div>${p.ex.map(e=>`<div class="exercise"><b>${esc(e.name)}</b><span>${e.sets} подх.</span><span>${e.reps} повт.</span></div>`).join('')}</div>`:`<div class="workout"><button id="editWorkout" class="btn soft">Добавить программу</button></div>`;$('editWorkout').onclick=editWorkout}
async function editWorkout(){const old=state.sportPlan[selectedDay]||{title:'',ex:[]},title=prompt('Название тренировки',old.title);if(title===null)return;const lines=prompt('Название;подходы;повторения — каждое упражнение с новой строки',old.ex.map(x=>`${x.name};${x.sets};${x.reps}`).join('\n'));if(lines===null)return;state.sportPlan[selectedDay]={title,ex:lines.split('\n').map(x=>{const[a,s,r]=x.split(';');return{id:uid(),name:(a||'').trim(),sets:+s||1,reps:+r||1}}).filter(x=>x.name)};await save('sport-plan')}
function fillCats(){const old=$('expenseCategory').value;$('expenseCategory').innerHTML=state.expenseCategories.map(c=>`<option>${esc(c.name)}</option>`).join('');if([...$('expenseCategory').options].some(o=>o.value===old))$('expenseCategory').value=old}
function renderExpenses(){fillCats();const per=+$('expensePeriod').value,t=dayKey(),arr=state.expenses.filter(e=>days(e.date,t)<per);$('expenseList').innerHTML=state.expenses.map(e=>`<div class="expense"><div class="grow"><b>${esc(e.name)}</b><div class="muted">${e.date} · ${esc(e.category)}</div></div><div class="amount">${money(e.amount)}</div><button class="btn red" data-expdel="${e.id}">×</button></div>`).join('')||'<div class="muted">Трат пока нет</div>';drawExpense(arr)}
function drawExpense(arr){const sums={};arr.forEach(e=>sums[e.category]=(sums[e.category]||0)+(+e.amount||0));const cats=Object.entries(sums),c=$('expenseChart'),ctx=c.getContext('2d'),r=devicePixelRatio||1,W=c.clientWidth,H=280;c.width=W*r;c.height=H*r;ctx.scale(r,r);ctx.clearRect(0,0,W,H);const total=cats.reduce((s,[,v])=>s+v,0)||1;let a=-Math.PI/2;cats.forEach(([name,v])=>{const cat=state.expenseCategories.find(x=>x.name===name),na=a+v/total*Math.PI*2;ctx.beginPath();ctx.moveTo(W/2,H/2);ctx.arc(W/2,H/2,Math.min(W,H)*.36,a,na);ctx.closePath();ctx.fillStyle=cat?.color||'#999';ctx.fill();a=na});ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(W/2,H/2,Math.min(W,H)*.18,0,Math.PI*2);ctx.fill();ctx.fillStyle='#222';ctx.font='bold 15px sans-serif';ctx.textAlign='center';ctx.fillText(money(total),W/2,H/2+5);$('expenseLegend').innerHTML=cats.map(([n,v])=>{const cat=state.expenseCategories.find(x=>x.name===n);return `<span><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${cat?.color||'#999'}"></i> ${esc(n)}: ${money(v)}</span>`}).join('')}
function renderReports(){$('historyList').innerHTML=state.logs.slice(0,200).map(x=>`<div class="history"><div class="grow"><b>${esc(x.label)}</b><div class="muted">${x.date} · ${x.time}</div></div><div class="amount">${x.delta>=0?'+':''}${fmtPct(x.delta)}</div></div>`).join('')||'<div class="muted">История появится после действий</div>';drawReport()}
function fillReportProjects(){const old=$('reportProject').value;$('reportProject').innerHTML='<option value="all">Все проекты</option>'+state.projects.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');if([...$('reportProject').options].some(o=>o.value===old))$('reportProject').value=old}
function drawReport(){const c=$('reportChart'),ctx=c.getContext('2d'),r=devicePixelRatio||1,W=c.clientWidth,H=280;c.width=W*r;c.height=H*r;ctx.scale(r,r);ctx.clearRect(0,0,W,H);const period=+$('reportPeriod').value,met=$('reportMetric').value,pid=$('reportProject').value,arr=[];for(let i=period-1;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);const k=dayKey(d);let v=0;if(met==='score'){const s=state.snapshots.find(x=>x.date===k);v=s?(pid==='all'?s.score:(s.projects[pid]||0)):0}else{const ls=state.logs.filter(x=>x.date===k&&(pid==='all'||x.projectId===pid));v=met==='earned'?ls.filter(x=>x.delta>0).reduce((s,x)=>s+x.delta,0):met==='lost'?-ls.filter(x=>x.delta<0).reduce((s,x)=>s+x.delta,0):ls.reduce((s,x)=>s+x.delta,0)}arr.push({k,v})}const max=Math.max(.001,...arr.map(x=>Math.abs(x.v)));ctx.strokeStyle='#ddd';ctx.beginPath();ctx.moveTo(40,20);ctx.lineTo(40,235);ctx.lineTo(W-10,235);ctx.stroke();ctx.strokeStyle='#ff5a0a';ctx.lineWidth=3;ctx.beginPath();arr.forEach((x,i)=>{const px=40+i*((W-55)/Math.max(1,arr.length-1)),py=235-(x.v/max)*180;i?ctx.lineTo(px,py):ctx.moveTo(px,py)});ctx.stroke()}
function openProj(p,g){$('projectId').value=p?.id||'';$('projectGroup').value=p?.group||g;$('projectName').value=p?.name||'';$('projectType').value=p?.type||'money';$('projectColor').value=p?.color||'#ff5a0a';$('projectWeight').value=p?.weight??5;$('projectBudget').value=p?.budget??0;$('projectCurrent').value=p?.current??0;$('projectTarget').value=p?.target??100;$('projectNatural').value=p?.natural??0;$('projectGrace').value=p?.grace??7;$('projectIdle').value=p?.idle??.05;$('projectWeekdays').checked=!!p?.weekdays;$('projectDialog').showModal()}
function openNode(pid,parent){$('nodeProjectId').value=pid;$('nodeParentId').value=parent;$('nodeName').value='';$('nodeType').value='check';$('nodeColor').value='#ff8a3d';$('nodeWeight').value=1;$('nodeBudget').value=0;$('nodeTarget').value=1;$('nodeDaily').value='daily';$('nodeDialog').showModal()}
function categoriesDialog(){$('categoryList').innerHTML=state.expenseCategories.map(c=>`<div class="subrow"><span style="width:18px;height:18px;border-radius:50%;background:${c.color}"></span><div class="grow">${esc(c.name)}</div><button class="btn red" data-catdel="${c.id}">Удалить</button></div>`).join('');$('categoryDialog').showModal()}
function bind(){
 document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));document.querySelectorAll('.panel').forEach(x=>x.classList.remove('active'));b.classList.add('active');$(b.dataset.tab).classList.add('active')});
 $('addLife').onclick=()=>openProj(null,'life');$('addBusiness').onclick=()=>openProj(null,'business');
 $('projectsRoot').onclick=async e=>{const t=e.target;if(t.dataset.moveProject){const[id,d]=t.dataset.moveProject.split('|');await moveProject(id,+d);return}if(t.dataset.moveNode){const[p,n,d]=t.dataset.moveNode.split('|');await moveNode(p,n,+d);return}if(t.dataset.action)await action(t.dataset.action);if(t.dataset.toggle){const[p,n]=t.dataset.toggle.split('|');await toggle(p,n)}if(t.dataset.change){const[p,n,d]=t.dataset.change.split('|');await change(p,n,+d)}if(t.dataset.workout){const[id,d]=t.dataset.workout.split('|');await workout(id,+d)}if(t.dataset.addNode)openNode(t.dataset.addNode,'');if(t.dataset.child){const[p,n]=t.dataset.child.split('|');openNode(p,n)}if(t.dataset.edit)openProj(state.projects.find(x=>x.id===t.dataset.edit));if(t.dataset.del&&confirm('Удалить проект?')){state.projects=state.projects.filter(x=>x.id!==t.dataset.del);await save('del-project')}};
 $('projectsRoot').addEventListener('dragstart',e=>{dragProject=e.target.closest('[data-project]')?.dataset.project||null;dragNode=e.target.closest('[data-node]')?.dataset.node||null});$('projectsRoot').addEventListener('dragover',e=>e.preventDefault());$('projectsRoot').addEventListener('drop',async e=>{e.preventDefault();const tp=e.target.closest('[data-project]')?.dataset.project,tn=e.target.closest('[data-node]')?.dataset.node;if(dragProject&&tp&&dragProject!==tp){const a=state.projects.findIndex(x=>x.id===dragProject),b=state.projects.findIndex(x=>x.id===tp),[x]=state.projects.splice(a,1);state.projects.splice(b,0,x);await save('reorder-projects')}if(dragNode&&tn&&dragNode!==tn){const[pid,nid]=dragNode.split('|'),[tpid,tid]=tn.split('|');if(pid===tpid){const p=state.projects.find(x=>x.id===pid),a1=locateArray(p.children||[],nid),a2=locateArray(p.children||[],tid);if(a1&&a1===a2){const a=a1.findIndex(x=>x.id===nid),b=a1.findIndex(x=>x.id===tid);if(a>=0&&b>=0){const[x]=a1.splice(a,1);a1.splice(b,0,x);await save('reorder-nodes')}}}}dragProject=dragNode=null});
 $('weekTabs').onclick=e=>{if(e.target.dataset.day!==undefined){selectedDay=+e.target.dataset.day;renderSport()}};
 $('addExpense').onclick=async()=>{const n=$('expenseName').value.trim(),a=+$('expenseAmount').value;if(!n||a<=0)return;state.expenses.unshift({id:uid(),date:dayKey(),name:n,amount:a,category:$('expenseCategory').value});$('expenseName').value='';$('expenseAmount').value='';await save('expense')};$('expenseList').onclick=async e=>{if(e.target.dataset.expdel){state.expenses=state.expenses.filter(x=>x.id!==e.target.dataset.expdel);await save('expense-del')}};$('expensePeriod').onchange=renderExpenses;$('manageCategories').onclick=categoriesDialog;
 $('categoryList').onclick=async e=>{if(e.target.dataset.catdel){state.expenseCategories=state.expenseCategories.filter(x=>x.id!==e.target.dataset.catdel);await save('cat-del');categoriesDialog()}};$('addCategory').onclick=async e=>{e.preventDefault();const n=$('newCategoryName').value.trim();if(!n)return;state.expenseCategories.push({id:uid(),name:n,color:$('newCategoryColor').value});$('newCategoryName').value='';await save('cat-add');categoriesDialog()};
 $('reportProject').onchange=drawReport;$('reportPeriod').onchange=drawReport;$('reportMetric').onchange=drawReport;$('exportBtn').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));a.download='life-rpg-data.json';a.click()};$('importInput').onchange=async e=>{const f=e.target.files[0];if(!f)return;state={...defaultState(),...JSON.parse(await f.text())};migrate();await save('import')};
 $('settingsBtn').onclick=()=>{$('syncUrl').value=state.sync.url||'';$('syncKey').value=state.sync.key||'';$('syncUser').value=state.sync.user||'';$('syncDialog').showModal()};$('syncBtn').onclick=()=>performSync({manual:true});$('pullServerBtn').onclick=()=>performSync({manual:true,mode:'pull'});$('pushServerBtn').onclick=()=>performSync({manual:true,mode:'push'});$('saveSync').onclick=async e=>{e.preventDefault();state.sync={url:$('syncUrl').value.trim(),key:$('syncKey').value.trim(),user:$('syncUser').value.trim()};$('syncDialog').close();await save('sync-settings')};
 $('saveProject').onclick=async e=>{e.preventDefault();const id=$('projectId').value,o=state.projects.find(x=>x.id===id),p={id:id||uid(),group:$('projectGroup').value,name:$('projectName').value.trim(),type:$('projectType').value,color:$('projectColor').value,weight:+$('projectWeight').value||0,budget:+$('projectBudget').value||0,current:+$('projectCurrent').value||0,target:+$('projectTarget').value||1,natural:+$('projectNatural').value||0,grace:+$('projectGrace').value||0,idle:+$('projectIdle').value||0,weekdays:$('projectWeekdays').checked,created:o?.created||dayKey(),last:o?.last||dayKey(),children:o?.children||[]};state.projects=id?state.projects.map(x=>x.id===id?p:x):[...state.projects,p];$('projectDialog').close();await save('project-save')};
 $('saveNode').onclick=async e=>{e.preventDefault();const pid=$('nodeProjectId').value,parent=$('nodeParentId').value,p=state.projects.find(x=>x.id===pid),n={id:uid(),name:$('nodeName').value.trim(),type:$('nodeType').value,color:$('nodeColor').value,weight:+$('nodeWeight').value||1,budget:+$('nodeBudget').value||0,target:+$('nodeTarget').value||1,daily:$('nodeDaily').value,children:[]};parent?find(p.children,parent).children.push(n):p.children.push(n);$('nodeDialog').close();await save('node-save')};window.addEventListener('online',()=>{net();scheduleAutoSync(300)});
 window.addEventListener('offline',()=>{net();setSync('offline')});
 window.addEventListener('focus',()=>scheduleAutoSync(250));
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')scheduleAutoSync(250)});
 window.addEventListener('pageshow',()=>scheduleAutoSync(250))
}
function net(){$('networkStatus').textContent=navigator.onLine?'Интернет доступен':'Офлайн-режим';$('networkStatus').className='badge '+(navigator.onLine?'good':'bad')}
async function syncBadge(){const q=await getQueue();$('syncStatus').textContent=q.length?`Ожидает синхронизации: ${q.length}`:'Сохранено на устройстве';$('syncStatus').className='badge '+(q.length?'warn':'good')}
function setSync(s){
 const m={
  offline:['Офлайн — данные сохранены на устройстве','warn'],
  local:['Сервер не настроен','warn'],
  pulling:['Проверяем обновления…','warn'],
  pulled:['Данные с сервера обновлены','good'],
  merging:['Объединяем изменения…','warn'],
  syncing:['Сохраняем в облако…','warn'],
  synced:['Синхронизировано','good'],
  error:['Не синхронизировано — повторим позже','warn'],
  empty:['На сервере пока нет данных','warn']
 }[s]||['Синхронизация…','warn'];
 $('syncStatus').textContent=m[0];
 $('syncStatus').className='badge '+m[1];
}
await initDB();
state=await getState();
if(!state){state=defaultState();await putState(state)}
else state={...defaultState(),...state};
migrate();bind();render();net();await syncBadge();
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js');
startPeriodicSync();
if(navigator.onLine)scheduleAutoSync(500);
