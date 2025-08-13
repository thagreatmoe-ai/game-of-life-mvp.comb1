/* app.js — v6.8 (Shop confirm + undoable purchases + token floor)
   Drop-in replacement for your current app.js. 
   If your HTML has the same IDs/classes as our previous build (shopList, histTable, etc.), this will work.
*/

// Short helpers
const $  = (s)=>document.querySelector(s);
const $$ = (s)=>Array.from(document.querySelectorAll(s));
const uid = ()=>Math.random().toString(36).slice(2,10);
const todayKey = ()=>new Date().toISOString().slice(0,10);

// ---- Basic state/bootstrap (kept compatible with prior v6 builds) ----
const DEFAULT_LEVELS = [200,300,400,500,600,800,1000,1200,1400,1600,1900,2200,2500];

function defaultState(){
  return {
    user:{name:'Player', avatarStage:0, prestigeBonus:0},
    theme:{bg:'#0b0f1a', panel:'#12172a', card:'#18203a', text:'#f4f7ff', muted:'#a6b0d6', accent:'#7b8cff', accent2:'#38d39f', danger:'#ff6b6b', border:'#253055'},
    levels: DEFAULT_LEVELS,
    config:{staminaLimit:500, resistHourBonus:15},
    streak:{d:0, protected:false},
    xp:0, level:1, tokens:0,
    day:{date:todayKey(), resistance:false, pointsToday:0},
    fields:[],
    tasks:[],
    titles:[],
    rewards:[],
    history:[]
  };
}

function save(){ localStorage.setItem('gol_state', JSON.stringify(state)); }
function load(){
  try {
    const raw = localStorage.getItem('gol_state');
    return raw ? JSON.parse(raw) : defaultState();
  } catch(e){
    return defaultState();
  }
}

let state = load();

// -- Cosmetic (theme)
function applyTheme(t){ const r=document.documentElement; for(const k in t) r.style.setProperty('--'+k, t[k]); }
applyTheme(state.theme||defaultState().theme);

// ---- Level math ----
const xpReq = (lvl)=> (state.levels||DEFAULT_LEVELS)[lvl-1] || DEFAULT_LEVELS.at(-1);
const fieldReq = (lvl)=> 200 + (lvl-1)*100;
function getField(id){ return (state.fields||[]).find(f=>f.id===id); }

function adjustMainXP(delta){
  if(delta===0) return;
  if(delta>0){
    state.xp += delta;
    while(state.level<= (state.levels||DEFAULT_LEVELS).length && state.xp >= xpReq(state.level)){
      state.xp -= xpReq(state.level);
      state.level++;
    }
  } else {
    let k = -delta;
    while(k>0){
      if(state.xp >= k){
        state.xp -= k; k = 0; break;
      } else {
        k -= state.xp;
        if(state.level>1){
          state.level--;
          state.xp = xpReq(state.level)-1;
        } else {
          state.xp = 0; k = 0;
        }
      }
    }
  }
}
function adjustFieldXP(fid, delta){
  const f = getField(fid);
  if(!f) return;
  if(delta>0){
    f.xp += delta;
    while(f.xp >= fieldReq(f.level)){ f.xp -= fieldReq(f.level); f.level++; }
  }else if(delta<0){
    let k=-delta;
    while(k>0){
      if(f.xp >= k){ f.xp -= k; k=0; break; }
      else { k -= f.xp; if(f.level>1){ f.level--; f.xp = fieldReq(f.level)-1; } else { f.xp=0; k=0; } }
    }
  }
}

// ---- Titles / stamina / resistance multipliers ----
function sumBoost(scope){
  return (state.titles||[]).filter(t=>t.scope===scope).reduce((a,b)=>a + (Number(b.boost)||0), 0);
}
function finalPoints(base){
  const A = 1 + sumBoost('always')/100;
  const D = 1 + sumBoost('daily')/100;
  const W = 1 + sumBoost('week')/100;
  const M = 1 + sumBoost('month')/100;
  const R = state.day?.resistance ? (1 + (Number(state.config?.resistHourBonus)||0)/100) : 1;
  const S = (Number(state.day?.pointsToday)||0) > (Number(state.config?.staminaLimit)||0) ? 2 : 1;
  return Math.floor(base*A*D*W*M*R*S);
}
function tokensFromBase(base){ return Math.floor(Number(base||0)/5); }

// ---- Quantity / recurrence helpers (compatible with prior v6) ----
function targetForFreq(t){
  if(t.freq==='daily' || t.freq==='once') return Number(t.qtyValue || 1);
  return Number((t.periodTarget!=null ? t.periodTarget : t.qtyValue) || 1);
}
function unitLabel(u){ return u==='minutes'?'min':(u==='hours'?'h':'times'); }

function rangeWeek(d){
  const dt=new Date(d); const w=(dt.getDay()+6)%7;
  const s=new Date(dt); s.setDate(dt.getDate()-w);
  const e=new Date(s); e.setDate(s.getDate()+6);
  return [s.toISOString().slice(0,10), e.toISOString().slice(0,10)];
}
function rangeMonth(d){
  const dt=new Date(d); const s=new Date(dt.getFullYear(),dt.getMonth(),1);
  const e=new Date(dt.getFullYear(),dt.getMonth()+1,0);
  return [s.toISOString().slice(0,10), e.toISOString().slice(0,10)];
}
function progressForRange(t, s, e){
  const rows=(state.history||[]).filter(h=>h.taskId===t.id && h.date>=s && h.date<=e && h.final>0);
  const u=t.qtyType||'times';
  const val=(u==='times') ? rows.length : rows.reduce((a,b)=>a + (Number(b.amount)||0), 0);
  const target=targetForFreq(t);
  return {val, target, done: val>=target, unit:u, remaining: Math.max(0, target-val)};
}
function progressNow(t){
  const d=todayKey();
  if(t.freq==='daily'||t.freq==='once'){ return progressForRange(t,d,d); }
  if(t.freq==='weekly'||t.freq==='custom'){ const [s,e]=rangeWeek(d); return progressForRange(t,s,e); }
  if(t.freq==='monthly'){ const [s,e]=rangeMonth(d); return progressForRange(t,s,e); }
  return {val:0,target:1,done:false,unit:t.qtyType||'times',remaining:1};
}
function isTaskActiveToday(t){
  if(state.level < (Number(t.levelReq)||1)) return false;
  const d=todayKey();
  if(t.freq==='daily'||t.freq==='once'){
    const pr = progressForRange(t,d,d);
    return !pr.done;
  }
  if(t.freq==='weekly'||t.freq==='custom'){
    const [s,e]=rangeWeek(d); return !progressForRange(t,s,e).done;
  }
  if(t.freq==='monthly'){
    const [s,e]=rangeMonth(d); return !progressForRange(t,s,e).done;
  }
  return true;
}

// ---- Purchase helpers (NEW) ----
function autoRefundPurchases(amountNeeded){
  let needed = Math.max(0, Number(amountNeeded)||0);
  if(needed <= 0) return;
  for(let i = state.history.length - 1; i >= 0 && needed > 0; i--){
    const row = state.history[i];
    if((row.flags || []).includes('purchase')){
      state.tokens -= row.tokens;   // subtracting a negative = refund
      needed -= (-row.tokens);
      state.history.splice(i, 1);
    }
  }
  save();
}

// ---- Renderers ----
function renderHeader(){
  $('#dateStr') && ($('#dateStr').textContent=new Date().toLocaleDateString());
  $('#level') && ($('#level').textContent=state.level);
  $('#xp') && ($('#xp').textContent=state.xp);
  $('#xpReq') && ($('#xpReq').textContent=xpReq(state.level));
  $('#tokens') && ($('#tokens').textContent=state.tokens);
  $('#resistState') && ($('#resistState').textContent=state.day?.resistance?'ON':'OFF');
}
function latestStatusFor(t){
  const d=todayKey();
  const row=(state.history||[]).slice().reverse().find(h=>h.taskId===t.id && h.date===d && (h.flags||[]).some(f=>f==='skip'||f==='postpone'));
  if(!row) return null;
  return (row.flags||[]).includes('skip')?'skip':'postpone';
}
function renderTaskCard({t,p,status}){
  const el=document.createElement('div'); let cls='item'; if(p.done) cls+=' done'; if(status==='skip') cls+=' skipped'; if(status==='postpone') cls+=' postponed'; el.className=cls;
  const badge=p.done?'<span class="badge success">Completed</span>':(status==='skip'?'<span class="badge skip">Skipped</span>':(status==='postpone'?'<span class="badge postpone">Postponed</span>':''));
  const info=`Base points${t.qtyType!=='times'?' (per unit)':''}: ${t.points} • Tokens/unit: ${Math.floor((t.points||0)/5)} • Penalty: ${Math.floor((Math.floor((t.points||0)/5))*3)} • Field: ${(getField(t.fieldId)||{}).name||'—'} • Req Lvl: ${t.levelReq||1}`;
  const progressText=`${p.val}/${p.target} ${unitLabel(t.qtyType)} • Freq: ${t.freq}${t.freq==='custom'||t.freq==='weekly'?` (${t.periodTarget}/week)`: (t.freq==='monthly'?` (${t.periodTarget}/mo)`: '')}`;
  const disabled = p.done || status==='skip' || status==='postpone';
  const units=(t.qtyType||'times')==='times'?'':`<label class="stack small narrow"><span>Add</span><input type="number" class="input small addQty" data-id="${t.id}" placeholder="${t.qtyType==='minutes'?'10':'1'}" inputmode="numeric"></label>`;
  el.innerHTML=`<div class="grow"><div class="row-between"><strong>${t.name}</strong>${badge}</div><div class="sub small">${info}</div><div class="sub small">Progress: <strong>${progressText}</strong></div></div>
  ${units}
  <label class="stack small narrow"><span>Status</span>
    <select class="input small statusSel" data-id="${t.id}">
      <option value="done"${(!status&&!p.done)?' selected':''}>Done</option>
      <option value="skip"${status==='skip'?' selected':''}>Skip</option>
      <option value="postpone"${status==='postpone'?' selected':''}>Postpone</option>
    </select>
  </label>
  <button class="btn alt small applyBtn" data-id="${t.id}" ${disabled?'disabled':''}>Apply</button>
  ${(p.val>0||status)?`<button class="btn alt small undoOne" data-id="${t.id}">Undo</button>`:''}`;
  el.querySelector('.applyBtn').onclick=()=>{
    const sel=el.querySelector('.statusSel').value;
    if(sel==='done'){ if((t.qtyType||'times')==='times'){ completeTask(t.id,1);} else { const amt=Number(el.querySelector('.addQty')?.value||0); if(amt<=0){alert('Enter amount');return;} completeTask(t.id,amt);} }
    if(sel==='skip') markStatus(t.id,'skip');
    if(sel==='postpone') markStatus(t.id,'postpone');
  };
  const u=el.querySelector('.undoOne'); if(u) u.onclick=()=> undoRecentForTask(t.id);
  return el;
}
function renderToday(){
  const list=$('#todayTasks'); if(!list) return; list.innerHTML='';
  const items=(state.tasks||[]).filter(t=>isTaskActiveToday(t));
  const A=[],S=[],P=[],D=[];
  items.forEach(t=>{ const p=progressNow(t), status=latestStatusFor(t); const d={t,p,status}; if(status==='skip') S.push(d); else if(status==='postpone') P.push(d); else if(p.done) D.push(d); else A.push(d); });
  [A,S,P,D].forEach(g=> g.forEach(d=> list.appendChild(renderTaskCard(d))));
  if(items.length===0){ const e=document.createElement('div'); e.className='sub small'; e.textContent='No tasks due today.'; list.appendChild(e); }
}
function renderFields(){
  const box=$('#fieldsList'); if(!box) return; box.innerHTML='';
  (state.fields||[]).forEach(f=>{
    const req=fieldReq(f.level), pct=Math.min(100, req?(f.xp/req*100):0);
    const it=document.createElement('div'); it.className='item';
    it.innerHTML=`<div class="grow"><strong>${f.name}</strong><div class="bar" style="margin-top:6px"><div class="fill" style="width:${pct}%"></div></div><div class="sub small">Level ${f.level} • ${f.xp}/${req}</div></div><button class="btn alt small" data-id="${f.id}">Delete</button>`;
    it.querySelector('button').onclick=()=>{ if(!confirm('You sure you want to delete this?')) return; state.fields=state.fields.filter(x=>x.id!==f.id); save(); renderFields(); };
    box.appendChild(it);
  });
}
function renderTitles(){
  const box=$('#titleList'); if(!box) return; box.innerHTML='';
  if((state.titles||[]).length===0){ box.innerHTML='<div class="sub small">No titles yet.</div>'; return; }
  state.titles.forEach(t=>{
    const it=document.createElement('div'); it.className='item';
    it.innerHTML=`<div class="grow"><strong>${t.name}</strong><div class="sub small">+${t.boost}% • ${t.scope}</div></div><button class="btn alt small">Delete</button>`;
    it.querySelector('button').onclick=()=>{ if(!confirm('You sure you want to delete this?')) return; state.titles=state.titles.filter(x=>x.id!==t.id); save(); renderTitles(); };
    box.appendChild(it);
  });
}
function renderShop(){
  const box = $('#shopList');
  if(!box){ return; }
  box.innerHTML = '';
  if((state.rewards||[]).length === 0){
    box.innerHTML = '<div class="sub small">No rewards yet.</div>';
    return;
  }

  state.rewards.forEach(r=>{
    const it = document.createElement('div');
    it.className = 'item';
    const can = (Number(state.tokens)||0) >= (Number(r.cost)||0);
    it.innerHTML = `
      <div class="grow">
        <strong>${r.name}</strong>
        <div class="sub small">Type: ${r.type} • Cost (tokens): ${r.cost}</div>
      </div>
      <button class="btn ${can ? '' : 'alt'} small buyBtn" ${can ? '' : 'disabled'}>Buy</button>
      <button class="btn alt small del">Delete</button>
    `;

    // Delete reward
    it.querySelector('.del').onclick = () => {
      if(!confirm('You sure you want to delete this?')) return;
      state.rewards = state.rewards.filter(x => x.id !== r.id);
      save(); renderShop();
    };

    // Buy with confirmation + history entry (undoable)
    const buyBtn = it.querySelector('.buyBtn');
    buyBtn.onclick = () => {
      if((Number(state.tokens)||0) < (Number(r.cost)||0)) return;
      if(!confirm(`Buy "${r.name}" for ${r.cost} tokens?`)) return;

      state.tokens = Number(state.tokens||0) - Number(r.cost||0);

      // Log purchase in history as undoable entry
      state.history.push({
        id: uid(),
        date: todayKey(),
        taskId: null,
        name: `Purchase: ${r.name}`,
        base: 0,
        final: 0,
        tokens: -Number(r.cost||0),          // negative tokens for purchases
        flags: ['purchase']
      });

      if(r.type === 'avatar'){
        state.user.avatarStage = Math.min(5, (state.user.avatarStage || 0) + 1);
      }

      save();
      renderHeader();
      renderShop();
      renderHistory();
      renderKPIs && renderKPIs();
    };

    box.appendChild(it);
  });
}
function renderHistory(){
  const tb=$('#histTable tbody'); if(!tb) return; tb.innerHTML='';
  (state.history||[]).slice().reverse().forEach(h=>{
    const isPurchase = (h.flags || []).includes('purchase');
    const within7 = (new Date(todayKey()) - new Date(h.date)) <= 7 * 86400000;
    const canUndo = isPurchase || within7;   // purchases: always undoable
    const tr=document.createElement('tr');
    tr.innerHTML=`
      <td>${h.date}</td>
      <td>${h.name}</td>
      <td>${h.base}</td>
      <td>${h.final}</td>
      <td>${h.tokens || 0}</td>
      <td class="small">${(h.flags || []).join(', ')}</td>
      <td>${canUndo ? '<button class="btn alt small">Undo</button>' : ''}</td>`;
    if(canUndo){
      tr.querySelector('button').onclick = () => undoEntry(h.id);
    }
    tb.appendChild(tr);
  });
}
function renderKPIs(){
  const k1=$('#kpiXpToday'), k2=$('#kpiXpWeek'), k3=$('#kpiTokens'), k4=$('#kpiStreakD');
  const todayXP = (state.history||[]).filter(h=>h.date===todayKey() && h.final>0).reduce((a,b)=>a+b.final,0);
  if(k1) k1.textContent=todayXP;
  const now=new Date();
  const weekXP=(state.history||[]).filter(h=> (new Date(h.date)) >= new Date(now-6*864e5)).reduce((a,b)=>a+b.final,0);
  if(k2) k2.textContent=weekXP;
  if(k3) k3.textContent=state.tokens||0;
  if(k4) k4.textContent=state.streak?.d||0;
}
function renderAll(){ renderHeader(); renderToday(); renderFields(); renderTitles(); renderShop(); renderHistory(); renderKPIs(); }

// ---- Actions ----
function completeTask(taskId, amountOr1){
  const t=(state.tasks||[]).find(x=>x.id===taskId); if(!t) return;
  if(state.level < (Number(t.levelReq)||1)){ alert('Locked by level'); return; }
  const p=progressNow(t);
  const qt=t.qtyType||'times';
  const adding = qt==='times'?1:Number(amountOr1||0);
  if(qt!=='times' && adding<=0){ alert('Enter amount'); return; }
  if(qt==='times' && p.val>=p.target){ alert('Target reached'); return; }
  const addUnits = qt==='times' ? 1 : Math.min(adding, p.remaining);
  const basePerUnit=Number(t.points)||0;
  const base = qt==='times' ? basePerUnit : basePerUnit*addUnits;
  const fin = finalPoints(base);
  state.day.pointsToday = Number(state.day.pointsToday||0) + fin;
  adjustFieldXP(t.fieldId, fin); adjustMainXP(fin);
  const tokensGain = tokensFromBase(base);
  state.tokens = Number(state.tokens||0) + tokensGain;
  state.history.push({id:uid(), date:todayKey(), taskId:t.id, name:t.name, base, final:fin, flags:['done'], fieldId:t.fieldId, unit:qt, amount:addUnits, tokens:tokensGain});
  save(); renderAll();
}
function markStatus(taskId, kind){ // skip or postpone
  const t=(state.tasks||[]).find(x=>x.id===taskId); if(!t) return;
  state.history.push({id:uid(), date:todayKey(), taskId:t.id, name:`${kind==='skip'?'Skipped':'Postponed'}: ${t.name}`, base:0, final:0, flags:[kind], fieldId:t.fieldId, unit:t.qtyType, amount:0, tokens:0});
  save(); renderAll();
}
function undoRecentForTask(taskId){
  const idx = (state.history||[]).slice().reverse().findIndex(h => h.taskId === taskId && h.date === todayKey());
  if(idx < 0) return;
  const i = state.history.length - 1 - idx;
  const h = state.history[i];

  const tokenDelta = h.tokens || 0;
  if(tokenDelta > 0 && (Number(state.tokens||0) - tokenDelta) < 0){
    const need = tokenDelta - (Number(state.tokens||0));
    if(confirm(`This undo would drop tokens below 0 by ${need}. Auto-refund latest purchase(s)?`)){
      autoRefundPurchases(need);
      if(Number(state.tokens||0) - tokenDelta < 0){
        alert('Not enough refundable purchases to cover. Undo cancelled.');
        return;
      }
    }else{
      return;
    }
  }

  if(h.final > 0){ adjustMainXP(-h.final); adjustFieldXP(h.fieldId, -h.final); }
  state.tokens = Number(state.tokens||0) - tokenDelta;
  state.history.splice(i,1);
  save(); renderAll();
}
function undoEntry(id){
  const i = state.history.findIndex(h => h.id === id); if(i < 0) return;
  const h = state.history[i];
  const isPurchase = (h.flags || []).includes('purchase');

  if(!isPurchase){
    const within7 = (new Date(todayKey()) - new Date(h.date)) <= 7 * 86400000;
    if(!within7){ alert('Undo window passed'); return; }
  }

  const tokenDelta = h.tokens || 0; // + for earned tokens, - for purchases
  if(tokenDelta > 0){
    const wouldBe = (Number(state.tokens||0)) - tokenDelta;
    if(wouldBe < 0){
      const need = tokenDelta - (Number(state.tokens||0));
      if(confirm(`This undo would drop tokens below 0 by ${need}. Auto-refund latest purchase(s)?`)){
        autoRefundPurchases(need);
        if((Number(state.tokens||0)) - tokenDelta < 0){
          alert('Not enough refundable purchases to cover. Undo cancelled.');
          return;
        }
      }else{
        return;
      }
    }
  }

  if(h.final > 0){ adjustMainXP(-h.final); adjustFieldXP(h.fieldId, -h.final); }
  state.tokens = Number(state.tokens||0) - tokenDelta; // refund if purchase (negative), subtract if undoing earned tokens
  state.history.splice(i,1);
  save(); renderAll();
}

// ---- Basic router/hooks used in our v6 builds ----
function renderAllSafe(){ try{ renderAll(); }catch(e){ /* ignore */ } }

window.addEventListener('DOMContentLoaded', ()=>{
  renderAllSafe();
  // tabbar
  $$('#tabbar .tab').forEach(b=> b.onclick=()=>{ const v=b.dataset.view; $$('#tabbar .tab').forEach(x=>x.classList.toggle('active', x===b)); $$('.view').forEach(vv=>vv.classList.remove('active')); const el=$('#view-'+v); el&&el.classList.add('active'); });
  // hamburger
  $('#hamburger') && ($('#hamburger').onclick=()=>{ const d=$('#drawer'); const b=$('#backdrop'); d&&d.classList.add('open'); if(b) b.style.display='block'; });
  $('#backdrop') && ($('#backdrop').onclick=()=>{ const d=$('#drawer'); const b=$('#backdrop'); d&&d.classList.remove('open'); if(b) b.style.display='none'; });

  // menu items (only those present in your HTML will fire)
  $$('#drawer .nav-item').forEach(b=> b.onclick=()=>{
    const name=b.dataset.open;
    const close=()=>{ const d=$('#drawer'); const bd=$('#backdrop'); d&&d.classList.remove('open'); if(bd) bd.style.display='none'; };
    close();
    if(name==='tasks') openTasks && openTasks();
    if(name==='fields') openFields && openFields();
    if(name==='titles') openTitles && openTitles();
    if(name==='rewards') openRewards && openRewards();
    if(name==='theme') openTheme && openTheme();
    if(name==='backup') openBackup && openBackup();
    if(name==='settings') openSettings && openSettings();
  });

  // protect streak confirm (if button exists)
  $('#btnProtect') && ($('#btnProtect').onclick=()=>{
    if(confirm('Do you want to protect your streak today?')){
      state.streak.protected = true;
      save(); renderHeader();
      alert('Today is protected.');
    }
  });

  // focus session start/stop (if present)
  let timer=null, left=0, sessM=25;
  $$('.sess').forEach(b=> b.onclick=()=>{ sessM=Number(b.dataset.m)||25; $('#customMin') && ($('#customMin').value=''); });
  $('#btnStartSession') && ($('#btnStartSession').onclick=()=>{
    const cm = Number($('#customMin')?.value || sessM);
    if(cm<=0) return;
    left = cm*60;
    clearInterval(timer);
    const box=$('#timerBox'); if(box) box.textContent=`Session ${cm}m started…`;
    timer=setInterval(()=>{
      left--;
      if(left<=0){
        clearInterval(timer);
        const b=$('#timerBox'); if(b) b.textContent='Session complete — log your task now!';
        navigator.vibrate?.(200);
      }else{
        const m=Math.floor(left/60), s=left%60;
        const b=$('#timerBox'); if(b) b.textContent=`Time left ${m}:${String(s).padStart(2,'0')}`;
      }
    },1000);
  });
  $('#btnStopSession') && ($('#btnStopSession').onclick=()=>{ clearInterval(timer); timer=null; const b=$('#timerBox'); if(b) b.textContent='Session stopped.'; navigator.vibrate?.(50); });
});
