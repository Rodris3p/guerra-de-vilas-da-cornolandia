'use strict';
const NAMES=['Dabrucs','ritter','coxinha','vini','varinat','tutu'];
const BUILDINGS={tower:{name:'Torre',emoji:'🏰',desc:'Defesa contra invasores'},wall:{name:'Muro',emoji:'🧱',desc:'Proteção da vila'},mine:{name:'Mina',emoji:'⛏️',desc:'Produção de ouro'},barracks:{name:'Quartel',emoji:'🏕️',desc:'Capacidade do exército'}};
const TROOPS={giants:{name:'Gigante',emoji:'🗿',size:2,desc:'2 vagas · forte contra muros'},archers:{name:'Arqueiro',emoji:'🏹',size:1,desc:'1 vaga · forte contra torres'},thieves:{name:'Ladrão',emoji:'🥷',size:1,desc:'1 vaga · rouba ouro extra'}};
const AVATARS=['🦁','🦊','🐔','🐉','🐺','🐻'];
const cfg=window.CORNOLANDIA_CONFIG||{}, onlineReady=!!(cfg.supabaseUrl&&cfg.supabaseKey);
const base=(cfg.supabaseUrl||'').replace(/\/$/,'');
const $=id=>document.getElementById(id);
const fmt=n=>Number(n||0).toLocaleString('pt-BR');
const email=name=>name.toLowerCase()+'@cornolandia.example';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state={players:[],history:[],me:null,screen:'village',demo:false,session:null,busy:false,target:null,army:{giants:0,archers:0,thieves:0}};
let socket,heartbeat,refreshTimer,noticeTimer,reconnectTimer,refreshing,authRefreshing;
const me=()=>state.players.find(p=>p.name===state.me);
const target=()=>state.players.find(p=>p.name===state.target);
const cap=p=>8+p.barracks*2;
const used=()=>state.army.giants*2+state.army.archers+state.army.thieves;
const defense=p=>12+5*p.tower+4*p.wall;
const strength=(a,p)=>a.giants*(4+p.wall*.5)+a.archers*(2+p.tower*.3)+a.thieves;
const starsFor=ratio=>ratio>=1.4?3:ratio>=1?2:ratio>=.6?1:0;
const loot=(p,s,t)=>s?Math.min(p.gold,Math.floor(p.gold*(s*5+t*2)/100)):0;
const starText=s=>'★'.repeat(s)+'☆'.repeat(3-s);
const avatar=name=>AVATARS[NAMES.indexOf(name)]||'🛡️';
const minePending=(p,now=Date.now())=>Math.min(p.mine*1440,p.pending_mine+Math.max(0,Math.floor((now-Date.parse(p.mine_clock))/60000))*p.mine*2);
function setTheme(theme){document.documentElement.dataset.theme=theme;$('theme').textContent=theme==='dark'?'☀️':'🌙';localStorage.setItem('cornolandia-theme',theme);}
setTheme(localStorage.getItem('cornolandia-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));
$('theme').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
$('player').innerHTML+='<optgroup label="Jogadores">'+NAMES.map(n=>'<option>'+n+'</option>').join('')+'</optgroup>';
if(!onlineReady)$('loginNotice').textContent='O modo online aguarda a configuração do servidor. Você pode testar a demonstração.';
function message(msg){$('notice').hidden=false;$('notice').textContent=msg;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').hidden=true,5500);}
function dialog(html){$('dialogContent').innerHTML=html;if(!$('dialog').open)$('dialog').showModal();}
$('closeDialog').onclick=()=>$('dialog').close();
async function api(path,opts={}){
  const headers={'apikey':cfg.supabaseKey,'Content-Type':'application/json',...(opts.auth!==false&&state.session?.access_token?{Authorization:'Bearer '+state.session.access_token}:{}),...opts.headers};
  const response=await fetch(base+path,{method:opts.method||'GET',headers,body:opts.body===undefined?undefined:JSON.stringify(opts.body)});
  let data;try{data=await response.json();}catch{data=null;}
  if(!response.ok){const err=new Error(data?.msg||data?.message||data?.error_description||data?.error||'Falha na conexão.');err.status=response.status;throw err;}
  return data;
}
function saveSession(session){state.session={...session,expires_at:session.expires_at||Math.floor(Date.now()/1000)+(session.expires_in||3600)};localStorage.setItem('cornolandia-session',JSON.stringify(state.session));}
async function token(){
  if(!state.session)throw Error('Sessão encerrada.');
  if(state.session.expires_at>Date.now()/1000+60)return;
  if(!authRefreshing)authRefreshing=api('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:state.session.refresh_token},auth:false}).then(s=>{saveSession(s);connectRealtime();}).finally(()=>authRefreshing=null);
  await authRefreshing;
}
const rpc=async (name,args={})=>{await token();return api('/rest/v1/rpc/'+name,{method:'POST',body:args});};
function initDemo(){
  let data;try{data=JSON.parse(localStorage.getItem('cornolandia-demo-v1')||'null');}catch{}
  if(data&&data.players?.length===6){state.players=data.players;state.history=data.history||[];return;}
  state.players=NAMES.map(name=>({name,gold:200,trophies:0,tower:1,wall:1,mine:1,barracks:1,pending_mine:0,mine_clock:new Date().toISOString()}));state.history=[];
}
function saveDemo(){localStorage.setItem('cornolandia-demo-v1',JSON.stringify({players:state.players,history:state.history}));}
function settleMine(p){const now=Date.now();let minutes=Math.max(0,Math.floor((now-Date.parse(p.mine_clock))/60000));p.pending_mine=minePending(p,now);p.mine_clock=new Date(Date.parse(p.mine_clock)+minutes*60000).toISOString();}
async function refresh(){
  if(state.demo){render();return;}
  if(refreshing)return refreshing;
  refreshing=(async()=>{await token();const result=await rpc('game_state');if(!result.me)throw Error('Sua conta não tem uma vila. Fale com o administrador.');
  state.me=result.me;state.players=result.players;state.history=result.history;render();})().finally(()=>refreshing=null);return refreshing;
}
function stopRealtime(){clearInterval(heartbeat);clearTimeout(reconnectTimer);if(socket){const old=socket;socket=null;old.onclose=null;old.close();}}
function connectRealtime(){
  if(state.demo||!state.session||!onlineReady)return;
  stopRealtime();let ref=1;let ws;
  try{ws=new WebSocket(base.replace(/^https/,'wss').replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(cfg.supabaseKey)+'&vsn=1.0.0');}catch{return;}
  socket=ws;ws.onopen=()=>{ws.send(JSON.stringify({topic:'realtime:game',event:'phx_join',payload:{config:{broadcast:{self:false},presence:{enabled:false},postgres_changes:[{event:'*',schema:'public',table:'villages'},{event:'INSERT',schema:'public',table:'battles'}]},access_token:state.session.access_token},ref:String(ref++)}));heartbeat=setInterval(()=>{if(ws.readyState===1)ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:String(ref++)}));},25000);};
  ws.onmessage=e=>{try{const msg=JSON.parse(e.data);if(msg.event==='postgres_changes')refresh().catch(()=>{});}catch{}};
  ws.onclose=()=>{clearInterval(heartbeat);if(socket===ws)reconnectTimer=setTimeout(connectRealtime,5000);};
}
async function launch(demo,name){
  state.demo=demo;state.target=null;state.army={giants:0,archers:0,thieves:0};state.me=name;
  if(demo){initDemo();saveDemo();}else await refresh();
  $('loginView').hidden=true;$('gameView').hidden=false;$('nav').hidden=false;
  $('mode').textContent=demo?'DEMONSTRAÇÃO LOCAL':'MULTIPLAYER ONLINE';showPage('village');clearInterval(refreshTimer);refreshTimer=setInterval(()=>{if(!state.demo)refresh().catch(()=>{});else renderMine();},state.demo?1000:10000);
  if(!demo)connectRealtime();
}
$('loginForm').onsubmit=async event=>{
  event.preventDefault();if(!onlineReady){$('loginNotice').textContent='O servidor ainda precisa ser configurado.';return;}
  const btn=event.submitter;btn.disabled=true;$('loginNotice').textContent='Entrando...';
  try{const session=await api('/auth/v1/token?grant_type=password',{method:'POST',auth:false,body:{email:email($('player').value),password:$('password').value}});saveSession(session);$('password').value='';await launch(false,$('player').value);$('loginNotice').textContent='';}
  catch(e){localStorage.removeItem('cornolandia-session');state.session=null;$('loginNotice').textContent=e.status===400?'Nome ou senha incorretos.':e.message;}
  finally{btn.disabled=false;}
};
$('demoBtn').onclick=()=>launch(true,$('player').value||NAMES[0]);
function showPage(page){state.screen=page;document.querySelectorAll('.page').forEach(el=>el.hidden=el.id!==page);document.querySelectorAll('nav button').forEach(el=>el.classList.toggle('active',el.dataset.page===page));render();window.scrollTo({top:0,behavior:'instant'});}
document.querySelectorAll('nav button').forEach(el=>el.onclick=()=>showPage(el.dataset.page));
function renderMine(){const p=me();if(!p)return;const pending=minePending(p);$('pending').textContent=fmt(pending)+' ouro';$('rate').textContent=fmt(p.mine*2);$('mineFill').style.width=(pending/(1440*p.mine)*100)+'%';$('collect').disabled=state.busy||pending===0;}
function render(){
  const p=me();if(!p)return;
  $('villageName').textContent='Vila de '+p.name;$('gold').textContent=fmt(p.gold);$('trophies').textContent=fmt(p.trophies);$('capacity').textContent='⚔️ '+cap(p)+' vagas';
  renderMine();
  if(state.screen==='village'){
    $('mapGrid').innerHTML=Object.entries(BUILDINGS).map(([key,b])=>'<button class="map-building" data-build="'+key+'"><span>'+b.emoji+'</span><b>'+b.name+'</b><small>NÍVEL '+p[key]+'</small></button>').join('');
    $('buildings').innerHTML=Object.entries(BUILDINGS).map(([key,b])=>'<div class="building"><div class="building-title"><span>'+b.emoji+'</span><div><b>'+b.name+'</b><small>Nível '+p[key]+'</small></div></div><small>'+b.desc+'</small><button data-build="'+key+'" '+(state.busy||p.gold<p[key]*100?'disabled':'')+'>Melhorar · 🪙 '+fmt(p[key]*100)+'</button></div>').join('');
    document.querySelectorAll('[data-build]').forEach(b=>b.onclick=()=>upgradeDialog(b.dataset.build));
  }else if(state.screen==='attack'){
    if(!target()||state.target===state.me)state.target=state.players.find(x=>x.name!==state.me)?.name;
    $('rivals').innerHTML=state.players.filter(x=>x.name!==state.me).map(x=>'<button class="rival '+(x.name===state.target?'selected':'')+'" data-rival="'+esc(x.name)+'"><span class="avatar">'+avatar(x.name)+'</span><span class="rival-info"><strong>'+esc(x.name)+'</strong><small>Defesa '+defense(x)+' · '+fmt(x.gold)+' ouro</small></span><span>🏆 '+fmt(x.trophies)+'</span></button>').join('');
    document.querySelectorAll('[data-rival]').forEach(b=>b.onclick=()=>{state.target=b.dataset.rival;render();});
    $('slots').textContent=used()+'/'+cap(p)+' vagas';$('armyFill').style.width=Math.min(100,used()/cap(p)*100)+'%';
    $('troops').innerHTML=Object.entries(TROOPS).map(([k,t])=>'<div class="troop"><span class="avatar">'+t.emoji+'</span><div class="troop-info"><b>'+t.name+'</b><small>'+t.desc+'</small></div><div class="stepper"><button aria-label="Remover '+t.name+'" data-unit="'+k+'" data-delta="-1" '+(state.army[k]===0||state.busy?'disabled':'')+'>−</button><b>'+state.army[k]+'</b><button aria-label="Adicionar '+t.name+'" data-unit="'+k+'" data-delta="1" '+(used()+t.size>cap(p)||state.busy?'disabled':'')+'>+</button></div></div>').join('');
    document.querySelectorAll('[data-unit]').forEach(b=>b.onclick=()=>{const k=b.dataset.unit,d=+b.dataset.delta;if(d<0&&state.army[k]>0||d>0&&used()+TROOPS[k].size<=cap(p)){state.army[k]+=d;render();}});
    const t=target();if(t){const f=strength(state.army,t),d=defense(t);$('estimate').innerHTML='<h2>Plano de batalha</h2><div class="stats-line"><span>Força base</span><strong>'+f.toFixed(1)+'</strong></div><div class="stats-line"><span>Defesa inimiga</span><strong>'+d+'</strong></div><div class="stats-line"><span>Previsão de estrelas</span><strong class="stars">'+starsFor(.8*f/d)+'–'+starsFor(1.2*f/d)+' ★</strong></div><p class="muted">A força real varia de 80% a 120%; o resultado é calculado no servidor no modo online.</p>';}
    $('attackBtn').disabled=state.busy||!t||used()===0||used()>cap(p)||p.gold<30;
  }else if(state.screen==='ranking'){
    const ordered=[...state.players].sort((a,b)=>b.trophies-a.trophies||a.name.localeCompare(b.name,'pt-BR'));$('leaderboard').innerHTML=ordered.map((x,i)=>'<div class="row"><span class="rank">'+(['🥇','🥈','🥉'][i]||i+1)+'</span><span class="avatar">'+avatar(x.name)+'</span><div class="row-info"><b>'+esc(x.name)+(x.name===state.me?' · você':'')+'</b><small>Vila nível '+(x.tower+x.wall+x.mine+x.barracks)+'</small></div><b>🏆 '+fmt(x.trophies)+'</b></div>').join('');
  }else if(state.screen==='history'){
    $('historyList').innerHTML=state.history.length?state.history.map(x=>'<div class="row"><span class="avatar">⚔️</span><div class="row-info"><b>'+esc(x.attacker)+' → '+esc(x.defender)+'</b><span class="stars">'+starText(x.stars)+'</span><small>'+new Date(x.created_at).toLocaleString('pt-BR')+' · '+fmt(x.loot)+' ouro</small></div><b>🏆 +'+(x.stars?x.stars*10:10)+'</b></div>').join(''):'<p class="empty">📜<br>As primeiras batalhas ainda serão escritas.</p>';
  }
}
async function action(fn){if(state.busy)return;state.busy=true;render();try{await fn();if(state.demo){saveDemo();render();}else await refresh();}catch(e){message(e.message||'Não foi possível concluir.');}finally{state.busy=false;render();}}
function upgradeDialog(key){const p=me(),b=BUILDINGS[key];if(!p)return;dialog('<div class="result"><div class="result-icon">'+b.emoji+'</div><h2>'+b.name+'</h2><p>Nível '+p[key]+' → '+(p[key]+1)+'</p><p>'+b.desc+'</p><button id="doUpgrade" class="gold-btn full" '+(p.gold<p[key]*100?'disabled':'')+'>Melhorar · 🪙 '+fmt(p[key]*100)+'</button></div>');$('doUpgrade').onclick=()=>{$('dialog').close();action(async()=>{if(state.demo){const cost=p[key]*100;if(p.gold<cost)throw Error('Ouro insuficiente.');if(key==='mine')settleMine(p);p.gold-=cost;p[key]++;}else await rpc('upgrade_building',{building:key});message(b.name+' melhorada!');});};}
$('collect').onclick=()=>action(async()=>{const p=me();let amount;if(state.demo){settleMine(p);amount=p.pending_mine;p.gold+=amount;p.pending_mine=0;}else amount=await rpc('collect_mine');message('🪙 '+fmt(amount)+' ouro coletado!');});
$('attackBtn').onclick=()=>action(async()=>{const p=me(),t=target(),a={...state.army};if(!t||p===t||used()===0||used()>cap(p)||p.gold<30)throw Error('Exército ou ouro insuficiente.');let result;
  if(state.demo){const factor=.8+Math.random()*.4,force=strength(a,t)*factor,d=defense(t),stars=starsFor(force/d),stolen=loot(t,stars,a.thieves);p.gold+=stolen-30;t.gold-=stolen;p.trophies+=stars*10;if(!stars)t.trophies+=10;result={attacker:p.name,defender:t.name,stars,loot:stolen,force,defense:d,created_at:new Date().toISOString()};state.history.unshift(result);state.history=state.history.slice(0,100);}
  else result=await rpc('launch_attack',{enemy_name:t.name,giants:a.giants,archers:a.archers,thieves:a.thieves});
  dialog('<div class="result"><div class="result-icon">'+(result.stars?'🎉':'🛡️')+'</div><h2>'+(result.stars?'Ataque vitorioso!':'A defesa resistiu!')+'</h2><div class="stars">'+starText(result.stars)+'</div><p>Força '+Number(result.force).toFixed(1)+' / defesa '+result.defense+'</p><p>🪙 Ouro roubado: <b>'+fmt(result.loot)+'</b><br>🏆 '+(result.stars?'+'+(result.stars*10)+' troféus para você':'+10 troféus para '+esc(t.name))+'</p></div>');
});
$('account').onclick=()=>{dialog('<h2>Conta de '+esc(state.me)+'</h2><p>'+ (state.demo?'Você está jogando no modo local.':'Sua vila está vinculada à sua conta.')+'</p><div class="account-actions">'+(!state.demo?'<label for="newPassword">Nova senha (mín. 8 caracteres)</label><input id="newPassword" type="password" autocomplete="new-password" maxlength="128"><button class="primary full" id="changePassword">Alterar senha</button>':'')+'<button class="secondary full" id="logout">Sair da vila</button></div>');if(!state.demo)$('changePassword').onclick=async()=>{const pwd=$('newPassword').value;if(pwd.length<8){message('Use ao menos 8 caracteres.');return;}try{await token();await api('/auth/v1/user',{method:'PUT',body:{password:pwd}});$('dialog').close();message('Senha alterada com sucesso.');}catch(e){$('dialog').close();message(e.message);}};
$('logout').onclick=async()=>{if(!state.demo&&state.session)try{await api('/auth/v1/logout',{method:'POST'});}catch{};stopRealtime();clearInterval(refreshTimer);localStorage.removeItem('cornolandia-session');state.session=null;state.me=null;$('dialog').close();$('gameView').hidden=true;$('nav').hidden=true;$('loginView').hidden=false;};};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.me&&!state.demo)refresh().catch(()=>{});});
(async()=>{if(!onlineReady)return;try{const stored=JSON.parse(localStorage.getItem('cornolandia-session')||'null');if(stored?.refresh_token){state.session=stored;await launch(false,null);}}catch{localStorage.removeItem('cornolandia-session');state.session=null;}})();
