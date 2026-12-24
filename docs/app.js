import {connectFirebase} from './firebase-service.js?v=users-6';
const D=window.LESSON_DATA, $=sel=>document.querySelector(sel), $$=sel=>[...document.querySelectorAll(sel)];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const localDay=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Minsk"});
const fmtDate=d=>d?d.split("-").reverse().join("."):"—";
const id=()=>crypto.randomUUID?.()??(Date.now()+"-"+Math.random().toString(36).slice(2));
const isScore=v=>[0,1,2].includes(v);
const sum=v=>v.scores.reduce((a,b)=>a+(isScore(b)?b:0),0);
const complete=v=>v.scores.length===10&&v.scores.every(isScore);
const level=n=>n>=16?"Высокий":n>=10?"Средний":"Зона развития";
const tone=n=>n>=16?"":n>=10?"mid":"low";
const threshold=n=>n>=16?"16–20 баллов: учитель ориентирован на реализацию новых требований к педагогической деятельности, реализует системно-деятельностный подход.":n>=10?"10–15 баллов: учитель недостаточно владеет технологией системно-деятельностного подхода.":"0–9 баллов: учитель не готов к применению системно-деятельностного подхода.";
const defaultDirs=demo=>({teachers:demo?["Демонстрационный педагог"]:[],subjects:[...D.subjects],classes:[...D.classes],goals:D.goals.map(x=>({...x})),types:[...D.types],resources:[...D.resources],teacherAssignments:{}});
const defaultProfile=()=>({name:"",position:"Заместитель директора",institution:"ГУО «Браславская гимназия имени Героя Советского Союза И.Н. Волчкова»"});
const fresh=()=>({teacher:"",subject:"",className:"",date:localDay(),topic:"",objective:"",goals:[],lessonType:"",lessonPlan:"",resources:[],extraResources:"",scores:Array(10).fill(null),notes:Array(10).fill(""),generalNotes:"",lessonOutcome:"",conclusion:"",recommendations:"",manualText:false,visitor:state.profile.name,position:state.profile.position,institution:state.profile.institution});
let mode="demo", api=null,user=null, unsub=[], draftTimer=null, toastTimer=null, generationBusy=false, draftVersion=0;
const state={page:"dashboard",directories:defaultDirs(true),profile:defaultProfile(),visits:[],draft:null,editId:null,dirty:false,filter:{q:"",teacher:"",subject:"",className:"",goal:"",from:"",to:""},goalSearch:"",sort:"desc",readOnly:false,canManage:false,access:null,accessBusy:false,accessError:""};
const pages={dashboard:"Обзор",form:"Карта анализа урока",archive:"Архив посещений",analytics:"Аналитика",directories:"Справочники",profile:"Профиль",users:"Пользователи"};
function toast(msg){const el=$("#toast");el.textContent=msg;el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),4200)}
function showError(e){console.error(e);toast("Не удалось выполнить действие. "+(e?.message||"Проверьте подключение и повторите попытку."))}
function getLocal(k,def){try{return JSON.parse(localStorage.getItem("lesson-journal-v1-"+k))??def}catch{return def}}
function putLocal(k,v){localStorage.setItem("lesson-journal-v1-"+k,JSON.stringify(v))}
function normalizeDirectories(raw,demo=false){const base=defaultDirs(demo);return {...base,...(raw||{}),teacherAssignments:raw?.teacherAssignments&&typeof raw.teacherAssignments==="object"&&!Array.isArray(raw.teacherAssignments)?raw.teacherAssignments:{}}}
function validatedRoster(data){
  if(data?.schema!=="lesson-journal-roster-v1"||!Array.isArray(data.teachers)||data.teachers.length>300||!Array.isArray(data.classes)||!Array.isArray(data.subjects))throw Error("Неверный формат файла справочника.");
  const norm=(a,max,len)=>{if(!Array.isArray(a)||a.length>max||a.some(x=>typeof x!=="string"||!x.trim()||x.length>len))throw Error("Некорректные записи справочника.");return [...new Set(a.map(x=>x.trim()))]};
  const classes=norm(data.classes,100,30),subjects=norm(data.subjects,200,300);
  const teachers=data.teachers.map(t=>{if(typeof t?.name!=="string"||!t.name.trim()||t.name.length>300||["__proto__","constructor","prototype"].includes(t.name.trim())||typeof(t.note??"")!=="string"||(t.note??"").length>1000)throw Error("Некорректная запись педагога.");return {name:t.name.trim(),classes:norm(t.classes,100,30).filter(c=>classes.includes(c)),note:(t.note??"").trim()}});
  if(new Set(teachers.map(x=>x.name)).size!==teachers.length)throw Error("В файле повторяются имена педагогов.");
  return {classes,subjects,teachers};
}
function mergedRoster(dirs,raw){const r=validatedRoster(raw),next=normalizeDirectories(structuredClone(dirs));
  next.teachers=[...new Set([...next.teachers.filter(t=>t!=="Демонстрационный педагог"),...r.teachers.map(x=>x.name)])].sort((a,b)=>a.localeCompare(b,"ru"));
  // Preserve custom directory entries, but replace previous built-in names and unlettered parallel defaults.
  const aliases={"Белорусский язык":"Беларуская мова","Белорусская литература":"Беларуская літаратура","Английский язык":"Иностранный язык (английский)","Немецкий язык":"Иностранный язык (немецкий)","Алгебра":"Математика","Геометрия":"Математика"};
  next.subjects=[...new Set([...r.subjects,...next.subjects.map(x=>aliases[x]||x)])];
  next.classes=[...new Set([...r.classes,...next.classes.filter(x=>!["5","6","7","8"].includes(x))])];
  next.teacherAssignments=Object.fromEntries([...Object.entries(next.teacherAssignments),...r.teachers.map(x=>[x.name,{classes:x.classes,note:x.note}])]);
  if(next.teachers.length>300||next.classes.length>100||next.subjects.length>200)throw Error("Слишком много записей в справочнике.");
  return next;
}
function loadDemo(){state.directories=normalizeDirectories(getLocal("directories",null),true);if(window.PRIVATE_ROSTER&&!getLocal("roster-v2-imported",false)){state.directories=mergedRoster(state.directories,window.PRIVATE_ROSTER);try{putLocal("directories",state.directories);putLocal("roster-v2-imported",true)}catch{}}state.profile=getLocal("profile",defaultProfile());state.visits=getLocal("visits",[]);const x=getLocal("draft",null);state.draft=x?.draft??fresh();state.editId=x?.editId??null;state.dirty=!!x;showApp()}
function showApp(){ $("#login").hidden=true;$("#app").hidden=false;$("#modeBadge").textContent=mode==="demo"?"Демонстрация · данные в браузере":"Рабочий режим · Firebase";$("#logout").hidden=mode==="demo";$("#connection").textContent=mode==="demo"?"Локальный режим":"Общий журнал";$("#profileName").textContent=state.profile.name||user?.email||"Администратор";$("#manageUsersNav").hidden=!state.canManage;render()}
function closeSession(){unsub.forEach(f=>f());unsub=[];clearTimeout(draftTimer);draftVersion++;state.visits=[];state.draft=null;state.editId=null;state.readOnly=false;state.dirty=false;state.profile=defaultProfile();state.directories=defaultDirs(false);state.canManage=false;state.access=null;state.accessBusy=false;state.accessError="";$("#manageUsersNav").hidden=true;$("#app").hidden=true;$("#login").hidden=false}
let registrationMode=false, authEpoch=0, authStatus="", authBusy=false;
const PENDING_ACCESS="Заявка отправлена. Доступ к журналу пока не подтверждён. Дождитесь решения администратора.";
function setAuthStatus(message){authStatus=message;$("#loginStatus").textContent=message}
function setAuthMode(register,clearStatus=true){
  registrationMode=register;
  const form=$("#loginForm");
  $("#confirmPasswordRow").hidden=!register;
  form.elements.passwordRepeat.disabled=!register;
  form.elements.passwordRepeat.required=register;
  form.elements.passwordRepeat.value="";
  form.elements.password.autocomplete=register?"new-password":"current-password";
  if(register)form.elements.password.minLength=8;else form.elements.password.removeAttribute("minlength");
  $("#registrationHint").hidden=!register;
  $("#authSubmit").textContent=register?"Создать аккаунт":"Войти";
  $("#toggleRegistration").textContent=register?"Уже есть аккаунт? Войти":"Зарегистрироваться";
  $("#resetPassword").hidden=register;
  if(clearStatus)setAuthStatus("");
}
function setAuthBusy(busy){authBusy=busy;$("#authSubmit").disabled=busy;$("#toggleRegistration").disabled=busy||!api;$("#resetPassword").disabled=busy}
async function init(){
  const c=window.FIREBASE_CONFIG||{};
  if(!c.apiKey||!c.projectId||!c.authDomain){loadDemo();return}
  mode="firebase";$("#login").hidden=false;setAuthBusy(true);setAuthStatus("Подключение к Firebase…");
  try{
    api=await connectFirebase(c);setAuthBusy(false);setAuthStatus("");
    api.watchAuth(async u=>{
      const epoch=++authEpoch;closeSession();user=u;
      if(!u){$("#loginStatus").textContent=authStatus;return}
      try{
        const authorized=await api.authorized(u.uid);
        if(epoch!==authEpoch)return;
        if(!authorized){
          let status=PENDING_ACCESS;
          try{
            const decision=await api.requestAccess(u);
            if(decision==='rejected')status="Заявка отклонена. Если это ошибка, обратитесь к администратору гимназии.";
            if(decision==='revoked'||decision==='approved')status="Доступ к журналу не активен. Обратитесь к администратору гимназии.";
          }catch(e){console.error(e);status="Учётная запись создана или существует, но заявку пока не удалось отправить. Попробуйте войти снова или обратитесь к администратору.";}
          if(epoch!==authEpoch)return;
          setAuthStatus(status);await api.logout();return;
        }
        const [result,canManage]=await Promise.all([api.load(u.uid),api.canManage(u.uid).catch(()=>false)]);if(epoch!==authEpoch||user?.uid!==u.uid)return;
        state.canManage=canManage;
        state.directories=normalizeDirectories(result.directories);state.profile=result.profile||defaultProfile();state.visits=result.visits;state.draft=result.draft?.draft||fresh();state.editId=result.draft?.editId??null;state.dirty=!!result.draft;state.page="dashboard";
        setAuthStatus("");showApp();
        let revoke=()=>{setAuthStatus("Доступ к журналу отозван. Обратитесь к администратору.");toast("Доступ к журналу отозван.");api.logout()};
        unsub.push(api.watchAccess(u.uid,a=>{if(!a)revoke()},revoke),api.watchVisits(v=>{state.visits=v;if(["dashboard","archive","analytics"].includes(state.page))render()},showError),api.watchDirectories(v=>{state.directories=normalizeDirectories(v);if(state.page==="directories")render();else if(state.page==="form")updateClassHint()},showError));
      }catch(e){if(epoch!==authEpoch)return;setAuthStatus("Ошибка доступа к журналу. Проверьте подключение и настройки Firestore.");console.error(e);await api.logout().catch(()=>{});}
    });
  }catch(e){console.error(e);setAuthBusy(false);setAuthStatus("Не удалось подключиться к Firebase. Проверьте конфигурацию и интернет.")}
}
$("#toggleRegistration").onclick=()=>{if(!authBusy&&api){$("#loginForm").elements.password.value="";setAuthMode(!registrationMode)}};
$("#loginForm").addEventListener("submit",async e=>{
  e.preventDefault();if(authBusy)return;
  const form=e.currentTarget,fields=form.elements,email=fields.email.value.trim(),password=fields.password.value,register=registrationMode;
  if(!api){setAuthStatus("Firebase ещё не подключён.");return}
  if(register&&password.length<8){setAuthStatus("Придумайте пароль не короче 8 символов.");return}
  if(register&&password!==fields.passwordRepeat.value){setAuthStatus("Пароли не совпадают.");return}
  setAuthBusy(true);setAuthStatus(register?"Создаём учётную запись…":"Выполняем вход…");
  try{
    if(register){
      await api.register(email,password);
      setAuthMode(false,false);
      if(authStatus==="Создаём учётную запись…")setAuthStatus("Проверяем доступ…");
    }else{
      await api.login(email,password);
      if(authStatus==="Выполняем вход…")setAuthStatus("Проверяем доступ…");
    }
    fields.password.value="";fields.passwordRepeat.value="";
  }catch(error){
    const code=error?.code;
    if(register){
      const errors={"auth/email-already-in-use":"Аккаунт с таким адресом уже существует. Войдите или восстановите пароль.","auth/invalid-email":"Проверьте адрес электронной почты.","auth/weak-password":"Выберите более надёжный пароль.","auth/operation-not-allowed":"Регистрация временно недоступна.","auth/too-many-requests":"Слишком много попыток. Повторите позже.","auth/network-request-failed":"Ошибка сети. Проверьте подключение."};
      setAuthStatus(errors[code]||"Не удалось зарегистрироваться. Попробуйте позже.");
    }else setAuthStatus(code==="auth/network-request-failed"?"Ошибка сети. Проверьте подключение.":"Не удалось войти. Проверьте адрес и пароль.");
  }finally{setAuthBusy(false)}
});
$("#resetPassword").onclick=async()=>{if(authBusy)return;const email=$("#loginForm").elements.email.value.trim();if(!email||!api){setAuthStatus("Введите адрес электронной почты.");return}try{await api.reset(email);setAuthStatus("Если аккаунт существует, будет отправлена ссылка для восстановления.")}catch{setAuthStatus("Не удалось отправить запрос.")}};
$("#logout").onclick=async()=>{setAuthStatus("");if(state.dirty)await persistDraft().catch(showError);await api.logout()};
function nav(p){if(!pages[p]||(p==="users"&&!state.canManage))return;if(p==="form"&&!state.draft)state.draft=fresh();state.page=p;$("#menu").setAttribute("aria-expanded","false");$(".sidebar").classList.remove("open");render();window.scrollTo(0,0);if(p==="users")refreshAccess()}
function render(){if($("#app").hidden)return;if(state.page==="users"&&!state.canManage)state.page="dashboard";$("#breadcrumb").textContent=pages[state.page];$$("[data-page]").forEach(b=>b.classList.toggle("active",b.dataset.page===state.page));const content={dashboard:renderDashboard,form:renderForm,archive:()=>renderArchive(false),analytics:()=>renderArchive(true),directories:renderDirectories,profile:renderProfile,users:renderUsers}[state.page]();$("#main").innerHTML=content;if(state.page==="form"&&state.readOnly)$$("[data-field],[data-note],[data-goal],[data-resource],#customGoal,#lessonPlanFile,[data-action=score],[data-action=generate],[data-action=ai],[data-action=customGoal],[data-action=removeGoal]").forEach(el=>el.disabled=true);}
function head(title,sub,button=""){return `<div class="page-head"><div><h1>${title}</h1>${sub?`<p>${sub}</p>`:""}</div>${button}</div>`}
const scoreTag=v=>`<span class="tag ${tone(sum(v))}">${sum(v)} / 20</span>`;
function metrics(v){const avg=v.length?(v.reduce((a,b)=>a+sum(b),0)/v.length).toFixed(1).replace(".",","):"—";return `<div class="grid metrics">${[["Посещено уроков",v.length,"Завершённые карты"],["Педагогов",new Set(v.map(x=>x.teacher)).size,"Уникальные педагоги"],["Средний балл",avg,"Из 20 возможных"],["16–20 баллов",v.filter(x=>sum(x)>=16).length,"По исходной шкале"]].map(x=>`<div class="card metric"><div class="metric-label">${x[0]}</div><div class="metric-value">${x[1]}</div><div class="metric-hint">${x[2]}</div></div>`).join("")}</div>`}
function empty(text,action=""){return `<div class="empty"><div class="empty-symbol">▤</div><strong>${text}</strong>${action}</div>`}
function sorted(v){return [...v].sort((a,b)=>(b.date||"").localeCompare(a.date||"")||String(b.updatedAt||"").localeCompare(String(a.updatedAt||"")))}
function renderDashboard(){let v=sorted(state.visits);let draft=state.dirty?`<div class="notice success">Есть незавершённая карта: ${esc(state.draft?.teacher||"педагог не выбран")} · ${fmtDate(state.draft?.date)}. <button class="small secondary" data-page="form">Продолжить заполнение</button></div>`:"";return head("Журнал посещения уроков","Карты наблюдений, методический анализ и отчётность")+ (mode==="demo"?'<div class="notice">Это демонстрационный режим. Используйте условные данные. Для работы администрации подключите Firebase по инструкции в архиве проекта.</div>':"")+draft+`<section class="hero"><div><h2>Посещение и анализ урока</h2><p>Заполните карту, отметьте 10 критериев и получите готовый документ Word с методическими рекомендациями.</p></div><button data-action="new">＋ Создать карту</button></section>`+metrics(v)+`<div class="grid dashboard-grid"><section class="card"><div class="section-head"><h2>Последние посещения</h2><button class="ghost small" data-page="archive">Все карты</button></div>${v.length?v.slice(0,5).map(x=>`<div class="list-row"><div><strong>${esc(x.teacher)}</strong><small>${esc(x.subject)} · ${esc(x.className)} · ${fmtDate(x.date)}</small><small>${esc(x.topic)}</small></div><div class="row-buttons">${scoreTag(x)}<button class="secondary small" data-action="open" data-id="${esc(x.id)}">Открыть</button></div></div>`).join(""):empty("Посещений пока нет",'<button class="secondary small" data-action="new">Создать первую карту</button>')}</section><section class="card"><div class="section-head"><h2>Средние баллы</h2><button class="ghost small" data-page="analytics">Аналитика</button></div>${v.length?bars(v):empty("Данные появятся после сохранения карт")}</section></div>`}
function optionList(a,selected,placeholder="Выберите…"){const ls=[...a];if(selected&&!ls.includes(selected))ls.push(selected);return `<option value="">${placeholder}</option>`+ls.map(s=>`<option value="${esc(s)}" ${selected===s?"selected":""}>${esc(s)}</option>`).join("")}
function fieldInput(key,label,required=false,type="text",placeholder=""){return `<label>${label} ${required?'<span class="req">*</span>':""}<input data-field="${key}" type="${type}" value="${esc(state.draft[key])}" placeholder="${esc(placeholder)}" ${required?"required":""}></label>`}
function fieldSelect(key,label,list,required=false){return `<label>${label} ${required?'<span class="req">*</span>':""}<select data-field="${key}" ${required?"required":""}>${optionList(list,state.draft[key])}</select></label>`}
function assignment(name){return Object.hasOwn(state.directories.teacherAssignments||{},name)?state.directories.teacherAssignments[name]:null}
function classOptions(){const list=[...state.directories.classes],selected=state.draft.className,a=assignment(state.draft.teacher),preferred=(a?.classes||[]).filter(x=>list.includes(x));if(!preferred.length)return optionList(list,selected);const opt=x=>`<option value="${esc(x)}" ${selected===x?"selected":""}>${esc(x)}</option>`,others=list.filter(x=>!preferred.includes(x));if(selected&&!list.includes(selected))others.push(selected);return '<option value="">Выберите…</option><optgroup label="По расписанию педагога">'+preferred.map(opt).join("")+'</optgroup>'+(others.length?'<optgroup label="Другие классы">'+others.map(opt).join("")+'</optgroup>':"")}
function classHint(){const a=assignment(state.draft.teacher);return a?[a.classes?.length?"По расписанию: "+a.classes.join(", "):"",a.note||""].filter(Boolean).join(" · "):""}
function classSelect(){return `<label>Класс <span class="req">*</span><select data-field="className" required>${classOptions()}</select><small id="teacherClassHint" class="muted small-text">${esc(classHint())}</small></label>`}
function updateClassHint(){if(!state.draft)return;const select=$('[data-field="className"]'),hint=$("#teacherClassHint");if(select)select.innerHTML=classOptions();if(hint)hint.textContent=classHint()}
function fieldArea(key,label,placeholder="",rows=3){return `<label>${label}<textarea data-field="${key}" rows="${rows}" placeholder="${esc(placeholder)}">${esc(state.draft[key])}</textarea></label>`}
function planSection(){
  const p=String(state.draft.lessonPlan??'');
  return `<section class="card" id="lessonPlanSection"><div class="section-head"><h2>План урока</h2><span class="muted small-text">Необязательно</span></div>
  <p class="small-text muted">Вставьте текст или выберите Word (.docx) / текстовый файл (.txt), до 10 МБ. Файл читается в браузере; сохраняется только текст плана вместе с картой. Не включайте персональные сведения учащихся.</p>
  <label style="margin:12px 0">Загрузить план урока<input id="lessonPlanFile" type="file" accept=".docx,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" ${state.readOnly?'disabled':''}></label>
  <label>Текст плана урока<textarea data-field="lessonPlan" rows="9" maxlength="50000" placeholder="Вставьте этапы, задания, методы, планируемое оценивание и рефлексию…">${esc(p)}</textarea></label>
  <div class="small-text muted" id="lessonPlanCount" role="status" aria-live="polite">${p.length.toLocaleString('ru-RU')} / 50 000 символов</div><p class="small-text muted">План — это намерения педагога. Вывод не будет считать их состоявшимися действиями без подтверждения наблюдениями.</p></section>`;
}
function updatePlanCount(){const el=$("#lessonPlanCount");if(el)el.textContent=String(state.draft?.lessonPlan||'').length.toLocaleString('ru-RU')+' / 50 000 символов';}
async function importLessonPlan(input){
  if(state.readOnly||state.page!=="form"||!state.draft)return;
  const file=input.files?.[0];if(!file)return;
  const draft=state.draft,previous=draft.lessonPlan||'';
  input.disabled=true;
  try{
    const text=await window.LessonPlan.read(file);
    if(state.draft!==draft||state.page!=="form"||state.readOnly||String(draft.lessonPlan||'')!==String(previous)){toast("Карта или текст плана изменились. Выберите файл повторно.");return;}
    if(String(previous).trim()&&!confirm("Заменить текущий текст плана содержимым выбранного файла?"))return;
    draft.lessonPlan=text;const el=$('[data-field="lessonPlan"]');if(el)el.value=text;
    updatePlanCount();autoGenerate();touch();toast("Текст плана загружен. Его можно отредактировать.");
  }catch(e){toast(e?.message||"Не удалось прочитать файл плана.");}
  finally{input.value="";input.disabled=state.readOnly;}
}
function goalBody(){const selected=state.draft.goals;let list=state.directories.goals.filter(x=>x.text.toLowerCase().includes(state.goalSearch.toLowerCase()));return `<div class="chips">${selected.map(x=>`<span class="chip">${esc(x.text)}<button data-action="removeGoal" data-id="${esc(x.id)}" aria-label="Удалить цель">×</button></span>`).join("")||'<span class="muted small-text">Цели ещё не выбраны</span>'}</div><div class="goal-panel">${["Исходный справочник","Современные цели","Пользовательские цели"].map(group=>{let a=list.filter(x=>(x.group||"Пользовательские цели")===group);return a.length?`<div class="goal-group-title">${group}</div>`+a.map(x=>`<label class="goal-choice"><input type="checkbox" data-goal="${esc(x.id)}" ${selected.some(g=>g.id===x.id)?"checked":""}><span>${esc(x.text)}</span></label>`).join(""):""}).join("")||'<p class="muted" style="padding:12px">Цели не найдены</p>'}</div>${selected.length?`<div class="program"><strong>Программа наблюдения</strong>${selected.map(x=>`<div><strong>•</strong> ${esc(x.program||x.text)}</div>`).join("")}</div>`:""}`}
function criterionHtml(c,i){const v=state.draft;return `<section class="criterion" id="criterion-${i}"><div class="criterion-head"><h3 class="criterion-title"><span class="num">${i+1}</span><span>${esc(c.name)}</span></h3><span class="tag ${v.scores[i]===0?'low':v.scores[i]===1?'mid':''}">${isScore(v.scores[i])?v.scores[i]+" балл(а)":"Не оценён"}</span></div><div class="score-options">${c.descriptions.map((s,j)=>`<button class="score-choice ${v.scores[i]===j?'selected':''}" data-action="score" data-index="${i}" data-score="${j}" aria-pressed="${v.scores[i]===j}"><span class="score-no">${j}</span><span>${esc(s)}</span></button>`).join("")}</div><label class="note-field">Примечание к критерию<textarea data-note="${i}" rows="2" placeholder="Наблюдения, факты, примеры">${esc(v.notes[i])}</textarea></label></section>`}
function sideStatus(){const v=state.draft,count=v.scores.filter(isScore).length;return `<div class="card"><p class="metric-label">ИТОГОВЫЙ БАЛЛ</p><div style="display:flex;align-items:baseline;gap:5px;margin-top:8px"><span class="score-number">${sum(v)}</span><span class="muted">/ 20</span></div><div class="progress"><span style="width:${sum(v)*5}%"></span></div><p class="small-text muted">Оценено ${count} из 10 критериев</p><div class="score-nav">${v.scores.map((s,i)=>`<button data-action="jump" data-index="${i}" class="${s===0?'zero':s===1?'one':s===2?'done':''}" title="${esc(D.criteria[i].short)}">${i+1}</button>`).join("")}</div>${complete(v)?`<p class="small-text" style="margin-top:12px"><strong>${level(sum(v))}</strong><br>${esc(threshold(sum(v)))}</p>`:""}</div><div class="card action-stack"><button class="primary" data-action="save" ${state.readOnly?"disabled":""}>Сохранить карту</button><button class="secondary" data-action="draft" ${state.readOnly?"disabled":""}>Сохранить черновик</button><button class="secondary" data-action="preview">Предпросмотр</button><button class="secondary" data-action="word">Скачать Word (.docx)</button><button class="secondary" data-action="pdf">Скачать PDF</button><button class="secondary" data-action="print">Печать карты</button><div id="draftStatus" class="small-text muted">${state.dirty?"Есть изменения":state.editId?"Карта сохранена":"Черновик"}</div></div>`}
function renderForm(){if(!state.draft)state.draft=fresh();const v=state.draft;return head(state.readOnly?"Просмотр карты":state.editId?"Редактирование карты":"Новая карта анализа урока","Заполните сведения об уроке, оцените критерии и проверьте итоговые формулировки.",'<button class="secondary" data-page="archive">Архив посещений</button>')+(state.readOnly?'<div class="notice">Карта другого представителя администрации. Доступен просмотр и экспорт; изменения не сохраняются.</div>':"")+(!state.directories.teachers.length?'<div class="notice">Сначала добавьте педагогов в справочнике. <button class="small secondary" data-page="directories">Открыть справочники</button></div>':"")+`<div class="form-layout"><div class="form-stack"><section class="card"><div class="section-head"><h2>Сведения об уроке</h2></div><div class="form-grid">${fieldSelect("teacher","Педагог",state.directories.teachers,true)}${fieldSelect("subject","Учебный предмет",state.directories.subjects,true)}${classSelect()}${fieldInput("date","Дата посещения",true,"date")}<div class="span2">${fieldInput("topic","Тема урока",true,"text","Введите тему урока")}</div><div class="span2">${fieldArea("objective","Цель урока / планируемые результаты *","Например: сформировать умение…")}</div>${fieldSelect("lessonType","Тип урока",state.directories.types)}${fieldInput("visitor","ФИО посетившего урок *",true)}<div class="span2">${fieldInput("position","Должность посетившего урок *",true)}</div></div></section>
<section class="card"><div class="section-head"><h2>Цели посещения <span class="req">*</span></h2><span class="tag" id="goalCount">${v.goals.length} выбрано</span></div><input id="goalSearch" placeholder="Поиск цели посещения" aria-label="Поиск цели" value="${esc(state.goalSearch)}"><div id="goalBody">${goalBody()}</div><div class="inline-add"><input id="customGoal" placeholder="Своя цель посещения"><button class="secondary small" data-action="customGoal">Добавить</button></div></section>
${planSection()}
<section class="card"><div class="section-head"><h2>Используемые ресурсы</h2></div><div class="checkboxes">${[...new Set([...state.directories.resources,...v.resources])].map(x=>`<label class="resource"><input type="checkbox" data-resource="${esc(x)}" ${v.resources.includes(x)?"checked":""}>${esc(x)}</label>`).join("")}</div><div style="margin-top:12px">${fieldInput("extraResources","Другие ресурсы",false,"text","При необходимости")}</div></section>
<section class="card"><div class="section-head"><h2>Оценивание по 10 параметрам</h2><span class="muted small-text">0–2 балла</span></div><div id="criteria">${D.criteria.map(criterionHtml).join("")}</div></section>
<section class="card"><div class="section-head"><h2>Общие наблюдения</h2></div>${fieldArea("lessonOutcome","Выводы по уроку / достижение планируемых результатов","Что удалось установить на уроке?")}${fieldArea("generalNotes","Общие примечания","Дополнительные факты и наблюдения")}</section>
<section class="card" id="summary"><div class="section-head"><h2>Итоговый вывод и рекомендации</h2></div><div id="summaryReview" class="notice" hidden>Сведения об уроке, оценки или цели изменены. Проверьте вывод и рекомендации или сформируйте новый текст.</div><p class="muted small-text">Вывод без ИИ строится от выбранных целей посещения, плана урока (если добавлен) и фактических наблюдений. Примечания по критериям, общие наблюдения и результаты учитываются при составлении вывода; явные затруднения — при подборе рекомендаций. Проверьте и при необходимости отредактируйте текст перед сохранением.</p><div class="row-buttons" style="margin:12px 0"><button class="secondary small" data-action="generate">Сформировать без ИИ</button><button class="secondary small" data-action="ai" ${(!window.AI_CONFIG?.enabled||mode==="demo")?"disabled":""}>Индивидуальный вывод с ИИ</button></div>${(!window.AI_CONFIG?.enabled||mode==="demo")?'<p class="small-text muted">ИИ станет доступен после подключения защищённого Cloudflare Worker. Банк работает без ИИ.</p>':""}${fieldArea("conclusion","Вывод","Появится после оценки всех критериев",5)}${fieldArea("recommendations","Рекомендации","Конкретные методические шаги",6)}<p class="small-text muted" style="margin-top:9px">Оценки выставляет посетивший урок. Система не принимает кадровых решений.</p></section></div><aside class="sticky" id="sideStatus">${sideStatus()}</aside></div>`}
function updateFormParts(){if(state.page!=="form")return;$("#sideStatus").innerHTML=sideStatus();const g=$("#goalCount");if(g)g.textContent=state.draft.goals.length+" выбрано";}
function updateGoals(){if($("#goalBody"))$("#goalBody").innerHTML=goalBody();updateFormParts()}
function contextSeed(v){const x=[v.subject,v.topic,v.objective,v.lessonType,...v.scores,...(v.goals||[]).map(g=>g.id+' '+g.text),...(v.notes||[]),v.generalNotes,v.lessonOutcome,v.lessonPlan].join('|');let h=2166136261;for(let i=0;i<x.length;i++)h=Math.imul(h^x.charCodeAt(i),16777619);return h>>>0}
// Local methodology bank: each clause describes only the selected rubric level.
// Independent variants change wording, never the meaning of a score.
const bankClauses=[
  [
    ['в предметном содержании отмечены неточности','при изложении учебного материала отмечены отдельные ошибки'],
    ['предметное содержание представлено в пределах учебно-методического комплекта','изложение материала опирается на содержание УМК'],
    ['учебное содержание раскрыто с привлечением материалов, выходящих за рамки УМК','для раскрытия содержания наряду с УМК использованы дополнительные источники']
  ],[
    ['этап постановки учебной цели не представлен','организация целеполагания не нашла отражения в ходе урока'],
    ['педагог сформулировал понятную учащимся цель с обозначением ожидаемого результата','учебная цель обозначена педагогом в доступной для учащихся форме'],
    ['учащиеся включены в постановку цели и её удержание в ходе учебной деятельности','целеполагание организовано с участием учащихся и поддерживается на протяжении урока']
  ],[
    ['приёмы развития познавательной мотивации не нашли отражения в содержании урока','специальные приёмы стимулирования познавательного интереса не представлены'],
    ['мотивация поддерживается преимущественно на этапе постановки цели','проблемная ситуация используется для мотивации в начале учебной деятельности'],
    ['познавательная мотивация поддерживается на разных этапах урока','разнообразные приёмы мотивации сопровождают учебную деятельность на протяжении урока']
  ],[
    ['задания по работе с источниками информации не предусмотрены','работа учащихся с учебником и другими источниками не представлена в заданиях'],
    ['работа с информацией организована преимущественно под непосредственным руководством педагога','поиск и обработка информации учащимися осуществляются в рамках фронтальной работы'],
    ['учащимся предложены задания на самостоятельный поиск и обработку информации','работа с различными источниками ориентирована на самостоятельную продуктивную деятельность учащихся']
  ],[
    ['дифференциация учебных заданий не прослеживается','различия образовательных потребностей учащихся не отражены в дифференциации работы'],
    ['дифференциация представлена различными видами заданий и формами работы','использованы отдельные средства дифференциации, однако её основания требуют уточнения'],
    ['дифференциация заданий и форм работы имеет методическое обоснование','вариативность учебных заданий и форм работы опирается на обоснованные критерии дифференциации']
  ],[
    ['совместная деятельность в малых группах не предусмотрена','задания для содержательного сотрудничества учащихся не представлены'],
    ['сотрудничество учащихся носит эпизодический характер на фоне преобладания фронтальной работы','совместная деятельность учащихся представлена отдельными приёмами на фоне преимущественно фронтальной работы'],
    ['групповые, коллективные и индивидуальные формы учебной деятельности сочетаются','организация взаимодействия предусматривает сочетание индивидуальной и совместной работы']
  ],[
    ['поддержание благоприятной атмосферы и внимания учащихся вызывает затруднения','в организации психологически комфортной работы и удержании внимания учащихся отмечены затруднения'],
    ['создана психологически комфортная для работы атмосфера','на уроке поддерживается благоприятный психологический климат'],
    ['благоприятная психологическая атмосфера сочетается с вниманием к включённости учащихся','педагог поддерживает комфортную атмосферу и сохраняет внимание учащихся к работе']
  ],[
    ['инициатива в решении учебных задач преимущественно остаётся у педагога','в организации учебной деятельности преобладает передача готовых знаний и способов действий'],
    ['педагог направляет учащихся наводящими вопросами, периодически предоставляя им инициативу','сопровождение педагогом учебной деятельности сочетается с отдельными возможностями самостоятельного решения'],
    ['педагог предоставляет учащимся возможность самостоятельно искать решение учебной задачи','сопровождение учебной деятельности предполагает самостоятельный поиск решения при дозированной помощи педагога']
  ],[
    ['оценивание достигнутых учащимися результатов не представлено','проверка достигнутых результатов в содержании урока не прослеживается'],
    ['результаты оцениваются педагогом без представления критериев учащимся','оценивание осуществляется преимущественно педагогом, критерии для учащихся не обозначены'],
    ['оценивание опирается на понятные критерии и предусматривает участие учащихся','наряду с оценкой педагога предусмотрено оценивание учащимися на основе представленных критериев']
  ],[
    ['рефлексия способов работы и причин затруднений не предусмотрена','задания на осмысление учащимися своего продвижения не представлены'],
    ['осмысление учащимися результатов и затруднений организовано посредством отдельных рефлексивных заданий','рефлексия учебной деятельности представлена эпизодическими заданиями'],
    ['рефлексия направлена на осмысление способов достижения цели и возникших затруднений','разнообразные приёмы рефлексии помогают учащимся осмыслить способы работы и причины затруднений']
  ]
];
const bankFocus=['предметное содержание','организация целеполагания','познавательная мотивация','работа с источниками информации','дифференциация заданий','учебное сотрудничество','педагогическая поддержка','самостоятельность учащихся','критериальное оценивание','рефлексия учебной деятельности'];
const bankGroups=[{ids:[0,1,2],title:'Содержание, цель и мотивация'},{ids:[3,4,5],title:'Организация познавательной деятельности'},{ids:[6,7],title:'Педагогическое взаимодействие'},{ids:[8,9],title:'Оценивание и рефлексия'}];
const bankMaintain=['Продолжать использовать дополнительные источники, соотнося их с учебной целью.','Сохранять приёмы совместного целеполагания и возвращения к учебной цели.','Продолжать поддерживать познавательную мотивацию на каждом этапе урока.','Сохранять задания на самостоятельный поиск и критическое осмысление информации.','Продолжать обосновывать выбор уровней заданий и форм поддержки.','Сохранять содержательное сочетание индивидуальной, парной и групповой деятельности.','Продолжать поддерживать благоприятную атмосферу и включённость учащихся.','Сохранять пространство для самостоятельного поиска решения учащимися.','Продолжать использовать прозрачные критерии, самооценку и взаимооценку.','Сохранять разнообразные приёмы осмысления учащимися способов достижения цели.'];
// A visit purpose is distinct from the instructional objective. These lenses guide interpretation
// and further work; a numerical criterion alone is not evidence that a visit purpose was achieved.
const goalMethod={
 g1:['постановка проблемы, самостоятельность поиска решения и его аргументация','При использовании проблемного изложения предусматривать вопрос, требующий самостоятельного поиска решения; проверять, могут ли учащиеся объяснить ход рассуждений и обосновать вывод.'],
 g2:['соответствие форм работы учебной задаче, степень самостоятельности и включённость учащихся','Соотносить каждую форму работы с ожидаемым результатом: выделять задания для самостоятельного выполнения, сотрудничества и адресной помощи, а затем проверять вклад учащихся.'],
 g3:['осознанность усвоения, выделение существенного и применение знаний','Сочетать задания на воспроизведение, объяснение и перенос знаний; использовать краткую отсроченную проверку для оценки прочности усвоения.'],
 g4:['соответствие контрольных заданий планируемым результатам, обратная связь и коррекция','Соотносить контрольные задания с учебной целью; предусматривать понятные критерии и возможность исправить ошибку на основании обратной связи.'],
 g5:['содержательность межпредметных связей и самостоятельное применение знаний в новом контексте','Предлагать задания, требующие осознанного переноса знаний из другого предмета; просить учащихся объяснять, как выбранная связь помогает решить учебную задачу.'],
 g6:['устойчивость внимания, смена видов деятельности и включённость учащихся на разных этапах','Планировать смену содержательных видов деятельности с учётом учебной цели и отслеживать включённость учащихся, в том числе тех, кто редко отвечает.'],
 g7:['функция дидактического материала на разных этапах и характер действий учащихся','Подбирать раздаточные и дидактические материалы под конкретные учебные действия; включать задания, при выполнении которых учащиеся самостоятельно используют материал.'],
 g8:['соответствие методов содержанию, учебной цели и особенностям познавательной деятельности','При выборе методов соотносить их с характером материала и планируемым результатом; оценивать, какие учебные действия учащихся обеспечивает каждый приём.'],
 g9:['обоснованность выбранных приёмов, развитие умений и учёт индивидуальных потребностей','При апробации нового методического приёма заранее определять ожидаемый результат и способы его проверки; сопоставлять наблюдения с выполненными учащимися заданиями.'],
 g10:['соответствие технического средства учебной цели и его вклад в самостоятельную работу','Оценивать целесообразность технических средств через учебные действия и результат, а не само наличие оборудования; предусматривать задания и обратную связь.'],
 g11:['планирование самостоятельной работы, самоконтроль и осмысление способов действий','Предусматривать задания на составление плана действий, распределение времени и самопроверку; обсуждать с учащимися рациональные способы выполнения работы.'],
 g12:['содержательность устной речи, аргументация и коммуникативная практика учащихся','Создавать возможности для развёрнутых устных ответов и обсуждения; предлагать речевые опоры, критерии содержательности и задания с обменом аргументами.'],
 g13:['осознанность ответа, самостоятельность рассуждений и анализ ошибок','Включать в опрос вопросы, требующие обоснования ответа и анализа разных способов решения; использовать обратную связь для осмысления допущенных ошибок.'],
 g14:['раннее выявление учебных затруднений, дифференциация и своевременная помощь','Использовать короткие диагностические задания для выявления типичных затруднений; планировать адресную помощь и повторное выполнение задания с последующей проверкой.'],
 g15:['обоснованное сочетание фронтальной, групповой и индивидуальной работы','Соотносить форму организации с учебной задачей; предусматривать конкретный результат групповой работы и способ проверить индивидуальный вклад учащихся.'],
 g16:['самостоятельное применение общеучебных действий и способов работы с информацией','Включать задания на сравнение, обобщение, составление алгоритма и самопроверку; просить учащихся объяснять выбранный способ действия.'],
 g17:['соответствие инновационного приёма заявленной цели и наблюдаемый учебный эффект','Определять измеримые признаки результативности используемого приёма и проверять их по учебным работам и обратной связи, не ограничиваясь оценкой внешней активности.'],
 g18:['применение знаний в практическом или новом контексте, выбор способа действия и аргументация','Предусматривать задания в практическом контексте, где необходимо выбрать способ применения знаний и обосновать решение; проверять результат по понятным критериям.'],
 g19:['участие учащихся в постановке цели, самостоятельные действия и рефлексия способа решения','Организовывать постановку учебной задачи с участием учащихся, самостоятельный поиск способа решения и итоговое обсуждение того, как достигнут результат.'],
 g20:['доступность критериев, содержательность обратной связи, самооценка и коррекция действий','Знакомить учащихся с критериями до выполнения задания; организовывать обратную связь, самооценку и возможность доработать ответ по её результатам.'],
 g21:['соответствие заданий образовательным потребностям и характер адресной помощи','Предусматривать варианты заданий и опор по выявленным затруднениям учащихся; проверять продвижение по общей учебной цели, а не только факт выполнения работы.'],
 g22:['сопоставление информации, проверка её достоверности и аргументированность выводов','Включать задания на сопоставление источников, выявление оснований для доверия к информации и аргументацию самостоятельного вывода.'],
 g23:['педагогическая целесообразность цифрового ресурса, самостоятельность, проверка информации и цифровая этика','Подбирать цифровые ресурсы под конкретные учебные действия; предусматривать проверку полученной информации, самостоятельную работу и безопасное обращение с данными.'],
 g24:['содержательность взаимодействия, распределение ролей, аргументация и вклад каждого','Проектировать совместные задания с общей целью и индивидуальной ответственностью; предусматривать распределение ролей, объяснение решения и обсуждение вклада участников.'],
 g25:['соотнесение достигнутого результата с учебной целью, осмысление затруднений и следующих шагов','При завершении урока возвращаться к учебной цели; предлагать учащимся назвать достигнутый результат, способ его получения, затруднения и дальнейшие действия.'],
 g26:['доступность учебных заданий, уважительная коммуникация и своевременная поддержка','Предусматривать доступные способы участия и выполнения заданий, уважительную обратную связь и адресные опоры с учётом наблюдаемых образовательных потребностей.']
};
// Match only relatively explicit observations. Do not attempt sentiment analysis or infer missing facts.
// A matched action is a proposed next step, not an assertion about a person or a learning result.
const observationRules=[
 {id:'timeReflection',criteria:[9],re:/(?:не хватил[оа]|недостаточно) времени (?:на|для) (?:итогов[а-яё]* )?рефлекси[а-яё]*|рефлекси[а-яё]* (?:в конце урока )?не (?:проведен[аоы]|состоялась|организована)/iu,rec:'Предусмотреть в структуре урока время на итоговую рефлексию, используя короткие вопросы о достижении цели, затруднениях и следующих шагах.'},
 {id:'time',criteria:[],re:/(?:не хватил[оа]|недостаточно) времени (?:на|для) (?:закреплени[а-яё]*|провер[а-яё]*|подведени[а-яё]* итогов|самостоятельн[а-яё]* работ[а-яё]*)/iu,rec:'Уточнить распределение времени по этапам, заранее выделить время на самостоятельное выполнение задания, проверку и подведение итогов.'},
 {id:'participation',criteria:[5, 6],re:/не все (?:учащиеся|ученики|школьники|дети) (?:активно )?(?:участвовал[аи]|включил[аи]сь|были вовлечены|работали)|(?:отвечали|работали) (?:только )?одни и те же (?:учащиеся|ученики|дети)|часть (?:учащихся|учеников|детей) (?:оставал[а-яё]* |был[аио] )?пассивн[а-яё]*/iu,rec:'Организовать задания с индивидуальным вкладом каждого учащегося: использовать короткие индивидуальные ответы, распределение ролей и проверку включённости, а не только активности добровольцев.'},
 {id:'results',criteria:[8],re:/не все (?:учащиеся|ученики|школьники|дети) (?:справились|выполнили|усвоили|достигли|смогли)|часть (?:учащихся|учеников|детей) не (?:справилась|выполнила|поняла|усвоила)/iu,rec:'Уточнить конкретные затруднения с помощью короткого диагностического задания и предусмотреть вариативную тренировку с последующей проверкой продвижения.'},
 {id:'criteria',criteria:[8],re:/(?:критерии (?:оценивания|оценки) (?:не (?:озвучен[а-яё]*|представлен[а-яё]*|обозначен[а-яё]*|сформулирован[а-яё]*)|отсутствовал[аи]))|(?:критериев (?:оценивания|оценки) не было)/iu,rec:'До выполнения задания ознакомить учащихся с критериями успешного ответа, затем использовать их для обратной связи и самооценки.'},
 {id:'different',criteria:[4],re:/разноуровнев[а-яё]* задан[а-яё]* не (?:было|предусмотрено|предложено)|задания (?:были )?одинаков[а-яё]* для всех/iu,rec:'Предусмотреть задания с различными уровнями опоры, а также дополнительную самостоятельную задачу для учащихся, готовых к более сложной работе.'},
 {id:'reasoning',criteria:[7],re:/(?:учащиеся|ученики|школьники|дети) затруднял[а-яё]* (?:аргументировать|обосновать|объяснить)|(?:учащиеся|ученики|школьники|дети) не смогли (?:аргументировать|обосновать|объяснить)/iu,rec:'Использовать вопросы «почему?», «на каком основании?», «каким способом?» и образец аргументированного ответа, затем предложить самостоятельное обоснование.'},
 {id:'application',criteria:[7],re:/(?:учащиеся|ученики|школьники|дети) (?:затруднялись|не смогли) применить знани[а-яё]* (?:на практике|в (?:новой|нестандартной) ситуации)/iu,rec:'Предложить практическую задачу в новом контексте, сначала с опорой на образец переноса знаний, затем для самостоятельного решения с объяснением выбранного способа.'},
 {id:'onlyTeacher',criteria:[1],re:/(?:учитель|педагог) (?:сам[а]? )?сформулировал[а]? (?:учебную )?цель(?: урока)?[,.;]?\s*(?:без участия учащихся|учащиеся не участвовали)|цель (?:урока )?(?:была )?сформулирована (?:только |исключительно )?(?:учителем|педагогом),?\s*без участия учащихся/iu,rec:'Организовать целеполагание через вопрос, проблемную ситуацию или прогноз результата, предложив учащимся сформулировать цель и вернуться к ней в конце урока.'}
];
const bankClean=value=>String(value??'').replace(/\s+/g,' ').trim().replace(/[.!?;]+$/,'');
const bankQuote=value=>'«'+bankClean(value).replace(/[«»]/g,'"')+'»';
const bankCap=s=>s.charAt(0).toUpperCase()+s.slice(1);
function bankList(items){return items.length<2?(items[0]||''):items.slice(0,-1).join(', ')+' и '+items[items.length-1]}
function validGoalFocus(g){return [...new Set((Array.isArray(g?.focus)?g.focus:[]).filter(i=>Number.isInteger(i)&&i>=0&&i<10))];}
function getGoalMethod(g){const known=D.goals.find(x=>x.id===g.id);return known&&bankClean(known.text)===bankClean(g.text)?goalMethod[g.id]:null;}
function matchedObservations(v){
  // Preserve user observations as evidence; extract actions only from explicit phrases, not isolated keywords.
  const notes=[...(v.notes||[]),v.generalNotes,v.lessonOutcome].map(bankClean).filter(Boolean);
  return observationRules.filter(rule=>notes.some(note=>note.split(/(?<=[.!?;])\s+/u).some(sentence=>rule.re.test(sentence)&&!/(?:^|[\s,;:])(?:если|например|возможно|рекомендуется|планируется|неверно,? что|не означает,? что)(?:$|[\s,;:])/iu.test(sentence)&&!/не\s+(?:только|всегда)\s+не/iu.test(sentence))));
}
function observationActions(v){return matchedObservations(v).map(rule=>rule.rec);}
function generated(v){
  const seed=contextSeed(v)+Math.max(0,Number(v.bankVariant)||0)*31;
  const pick=(options,salt=0)=>options[((seed+salt)%options.length+options.length)%options.length];
  const goals=(v.goals||[]).filter(g=>bankClean(g?.text));
  const focus=[...new Set(goals.flatMap(validGoalFocus))];
  const order=[...new Set([...focus,...D.criteria.map((_,i)=>i)])];
  const ranked=order.filter(i=>v.scores[i]<2).sort((a,b)=>v.scores[a]-v.scores[b]);
  const subject=bankClean(v.subject),topic=bankClean(v.topic),objective=bankClean(v.objective);
  const lesson=topic?'урока по теме '+bankQuote(topic):'урока';
  const total=sum(v),scope=subject?' (учебный предмет '+bankQuote(subject)+')':'';
  let opening=pick([
    `По результатам посещения ${lesson}${scope} итоговая оценка составила ${total} из 20 баллов.`,
    `Анализ ${lesson}${scope} позволил оценить особенности его методической организации: ${total} из 20 баллов.`,
    `Методическая организация ${lesson}${scope} проанализирована по десяти критериям и оценена в ${total} из 20 баллов.`
  ]);
  if(goals.length)opening+=' '+(goals.length===1?'Цель посещения — ':'Цели посещения — ')+goals.map(g=>bankQuote(g.text)).join('; ')+'.';
  if(objective)opening+=' '+pick(['При этом учитывалась учебная цель — ','Наблюдение соотнесено с планируемым результатом урока — ','Ориентиром при анализе служила также учебная цель — '],7)+bankQuote(objective)+'.';
  // Extract a limited number of plan fragments relevant to the selected visit purposes.
  // They remain plans, never evidence of actual activities, achievement, or a criterion score.
  const hasPlan=Boolean(String(v.lessonPlan??'').trim());
  const planned=hasPlan&&window.LessonPlan?window.LessonPlan.excerpts(v.lessonPlan,goals):[];
  let planParagraph='';
  if(hasPlan){
    if(planned.length)planParagraph=pick(['В представленном плане урока обозначены следующие запланированные элементы: ','При рассмотрении плана урока выделены связанные с целью посещения фрагменты: ','Представленный план предусматривает, в частности, следующие элементы: '],29)+planned.map(bankQuote).join('; ')+'. ';
    else planParagraph='К карте приложен текст плана урока. ';
    planParagraph+=pick(['Фактическая реализация запланированного оценивается по наблюдениям, а не по самому плану.','Содержание плана характеризует намерения педагога; о выполнении намеченного следует судить по фактическим наблюдениям.'],31);
  }
  // Observations recorded under each criterion replace a generic paraphrase: they are the evidence.
  // We keep its score visible without assuming the note is positive/negative or resolving contradictions.
  const note=i=>bankClean(v.notes?.[i]);
  const matched=matchedObservations(v);
  const concern=new Set(matched.flatMap(r=>r.criteria));
  const clause=i=>pick(bankClauses[i][v.scores[i]],i*7+Math.floor(seed/(i+3)));
  const scoreWord=n=>n===0?'0 баллов':n===1?'1 балл':n+' балла';
  function evidence(i){
    if(!note(i)){if(v.scores[i]===2&&concern.has(i))return `По направлению «${bankFocus[i]}» выставлено ${scoreWord(v.scores[i])}; при интерпретации оценки необходимо также учесть соответствующее затруднение, отмеченное в наблюдениях.`;return bankCap(clause(i))+'.';}
    return pick([`По направлению «${bankFocus[i]}» (${scoreWord(v.scores[i])}) в ходе посещения отмечено: ${bankQuote(note(i))}.`,`Наблюдение по направлению «${bankFocus[i]}» (${scoreWord(v.scores[i])}): ${bankQuote(note(i))}.`,`В качестве фактического наблюдения по направлению «${bankFocus[i]}» (${scoreWord(v.scores[i])}) зафиксировано: ${bankQuote(note(i))}.`],i+4);
  }
  function paired(a,b){
    if(note(a)||note(b)||(v.scores[a]===2&&concern.has(a))||(v.scores[b]===2&&concern.has(b)))return evidence(a)+' '+evidence(b);
    const left=bankCap(clause(a)),right=clause(b),delta=v.scores[b]-v.scores[a];
    if(delta<0)return left+'. '+pick(['Вместе с тем ', 'Однако ', 'При этом '],a)+right+'.';
    if(delta>0)return left+'. '+pick(['В то же время ', 'При этом ', 'Наряду с этим '],a+1)+right+'.';
    return pick([left+', а '+right+'.',left+'. '+bankCap(right)+'.',left+'. При этом '+right+'.'],b+1);
  }
  function describe(ids){
    const grouped=bankGroups.map(g=>g.ids.filter(i=>ids.includes(i))).filter(x=>x.length);
    // Goals determine priority among the groups; keep related criteria together.
    grouped.sort((a,b)=>Math.min(...a.map(i=>ids.indexOf(i)))-Math.min(...b.map(i=>ids.indexOf(i))));
    return grouped.map(g=>g.length===3?evidence(g[0])+' '+paired(g[1],g[2]):g.length===2?paired(g[0],g[1]):evidence(g[0])).join(' ');
  }
  const lenses=[...new Set(goals.map(g=>getGoalMethod(g)?.[0]).filter(Boolean))];
  const customPrograms=[...new Set(goals.filter(g=>!getGoalMethod(g)).map(g=>bankClean(g.program)).filter(Boolean))];
  let targeted='';
  if(goals.length){
    if(lenses.length)targeted+='В связи с '+(goals.length===1?'выбранной целью':'выбранными целями')+' посещения при интерпретации наблюдений важны следующие аспекты: '+lenses.join('; ')+'. ';
    if(customPrograms.length)targeted+='В программе наблюдения обозначены дополнительные ориентиры: '+customPrograms.map(bankQuote).join('; ')+'. ';
    if(focus.length){
      targeted+=describe(focus);
      if(!focus.some(i=>note(i))&&!bankClean(v.generalNotes)&&!bankClean(v.lessonOutcome))targeted+=' Для оценки результативности именно в аспекте цели посещения необходимо дополнить баллы фактическими примерами учебной деятельности учащихся.';
    }else if(!bankClean(v.generalNotes)&&!bankClean(v.lessonOutcome)&&!order.some(i=>note(i)))targeted+='Самостоятельно заданную цель посещения следует соотнести с конкретными наблюдениями и результатами учебных заданий.';
  }
  const observations=[];
  if(bankClean(v.generalNotes))observations.push(pick(['При посещении урока дополнительно отмечено: ','Общие наблюдения дополняют анализ: ','В ходе наблюдения за учебной деятельностью зафиксировано: '],19)+bankQuote(v.generalNotes)+'.');
  if(bankClean(v.lessonOutcome))observations.push(pick(['Что касается достижения учебной цели, в карте зафиксировано: ','По итогам урока посетившим отмечено: ','О достигнутом учебном результате в наблюдениях указано: '],23)+bankQuote(v.lessonOutcome)+'.');
  const others=order.filter(i=>!focus.includes(i));
  let supporting=describe(others);
  if(targeted&&focus.length&&supporting)supporting=pick(['Вместе с тем общая организация урока характеризуется и другими особенностями. ','Дополняя анализ цели посещения, необходимо отметить следующие аспекты организации урока. ','В общей характеристике урока также существенны следующие наблюдения. '],9)+supporting;
  let ending=total>=16?pick(['В целом методическая организация урока по используемой шкале соответствует высокому уровню.','Совокупность оценок свидетельствует о высоком уровне организации посещённого урока.','По итогам наблюдения урок получил высокую оценку по установленным критериям.'],13):total>=10?pick(['В целом по принятой шкале организация урока соответствует среднему уровню; положительные элементы сочетаются с направлениями дальнейшего совершенствования.','Совокупность оценок характеризует организацию урока на среднем уровне.','Полученные оценки определяют средний уровень по используемой шкале и необходимость совершенствования отдельных компонентов урока.'],13):pick(['Полученные оценки указывают на необходимость последовательного совершенствования методической организации посещённого урока.','По совокупности оценок требуется методическая проработка организации учебной деятельности на уроке.','Результаты наблюдения определяют существенные резервы совершенствования организации урока по используемой шкале.'],13);
  const focusWeak=ranked.filter(i=>focus.includes(i));
  if(focusWeak.length)ending+=' С учётом цели посещения особого внимания '+(focusWeak.length===1?'требует ':'требуют ')+bankList(focusWeak.slice(0,3).map(i=>bankFocus[i]))+'.';
  else if(focus.length){const flagged=focus.filter(i=>concern.has(i));if(flagged.length)ending+=' Несмотря на высокие баллы по направлениям, связанным с целью посещения, конкретные наблюдения требуют дополнительного внимания к следующим аспектам: '+bankList(flagged.map(i=>bankFocus[i]))+'.';else ending+=' По баллам на направлениях, связанных с целью посещения, отмечены сильные стороны: '+bankList(focus.slice(0,3).map(i=>bankFocus[i]))+'.';}
  if(ranked.length){
    const priorities=ranked.filter(i=>!focusWeak.slice(0,3).includes(i)&&v.scores[i]===v.scores[ranked[0]]).slice(0,3);
    if(priorities.length){const lead=pick(priorities.length===1?['первоочередное направление дальнейшей работы — ','особого внимания при дальнейшем планировании требует следующий аспект: ']:['первоочередные направления дальнейшей работы — ','особого внимания при дальнейшем планировании требуют '],11);ending+=' '+(focusWeak.length?'Помимо этого, '+lead:bankCap(lead))+bankList(priorities.map(i=>bankFocus[i]))+'.';}
  }else if(!focus.length)ending+=' Целесообразно сохранять достигнутый уровень организации и обмениваться результативными приёмами работы.';
  if(!bankClean(v.lessonOutcome)&&objective)ending+=' '+pick(['Степень достижения учебной цели следует уточнить по фактическим результатам работы учащихся.','О достижении планируемого результата необходимо судить по выполнению учащимися учебных заданий.','Для вывода о достижении учебной цели важно соотнести её с результатами выполненной учащимися работы.'],17);
  // Goal-specific actions and note-derived steps lead the recommendations, followed by every low criterion.
  let recommendations=[];
  const observed=matched.map(r=>r.rec);
  recommendations.push(...observed);
  const goalRecs=[...new Set(goals.map(g=>getGoalMethod(g)?.[1]).filter(Boolean))];
  recommendations.push(...goalRecs);
  if(goals.some(g=>!getGoalMethod(g)))recommendations.push('По самостоятельно заданной цели посещения сопоставить записанные наблюдения с её содержанием и определить конкретный следующий методический шаг совместно с педагогом.');
  if(ranked.length){
    const groups=bankGroups.map(g=>({...g,selected:ranked.filter(i=>g.ids.includes(i))})).filter(g=>g.selected.length);
    groups.sort((a,b)=>ranked.indexOf(a.selected[0])-ranked.indexOf(b.selected[0]));
    recommendations.push(...groups.map(g=>g.selected.map(i=>D.criteria[i].rec[v.scores[i]]).join(' ')));
  }else if(!goalRecs.length){
    const preserve=focus.length?focus.slice(0,3):pick([[1,8],[3,9],[5,7],[2,4]],15);
    recommendations.push(...preserve.map(i=>bankMaintain[i]));
    recommendations.push('Обобщать результативные методические приёмы и делиться опытом их применения с коллегами.');
  }
  if(hasPlan)recommendations.push(pick(['Сопоставить запланированные этапы и задания с фактическими наблюдениями и результатами учащихся; при необходимости уточнить дальнейшее планирование.','При корректировке плана урока учитывать отмеченные в карте наблюдения, соотнося предусмотренные учебные действия с планируемыми результатами.'],33));
  if((observations.length||order.some(i=>note(i)))&&!observed.length)recommendations.push('При обсуждении результатов посещения опираться на конкретные наблюдения, зафиксированные в карте; при необходимости уточнить дальнейшие действия и способы проверки их результативности.');
  return {conclusion:[opening,planParagraph,targeted.trim(),observations.join(' '),supporting,ending].filter(Boolean).join('\n\n'),recommendations:[...new Set(recommendations)].map((x,i)=>(i+1)+'. '+x).join('\n')};
}
function autoGenerate(force=false){const v=state.draft;if(!complete(v)){if(force)toast("Оцените все десять критериев.");return false}if(v.manualText&&!force){const n=$("#summaryReview");if(n)n.hidden=false;return false;}Object.assign(v,generated(v),{manualText:false});const warning=$("#summaryReview");if(warning)warning.hidden=true;for(const key of ["conclusion","recommendations"]){let el=$(`[data-field="${key}"]`);if(el)el.value=v[key]}return true;}
function touch(){if(state.readOnly)return;state.dirty=true;clearTimeout(draftTimer);draftTimer=setTimeout(()=>persistDraft().catch(showError),900);const x=$("#draftStatus");if(x)x.textContent="Автосохранение…";draftVersion++}
async function persistDraft(){if(!state.draft||state.readOnly||!state.dirty)return;const version=draftVersion,val={draft:structuredClone(state.draft),editId:state.editId};if(mode==="demo")putLocal("draft",val);else if(user)await api.saveDraft(user.uid,val);if(version===draftVersion&&$("#draftStatus"))$("#draftStatus").textContent="Черновик сохранён"}
async function clearDraft(){clearTimeout(draftTimer);draftVersion++;if(mode==="demo")localStorage.removeItem("lesson-journal-v1-draft");else await api.clearDraft(user.uid);state.dirty=false}
async function newCard(){if(state.dirty&&!state.readOnly&&!confirm("Новая карта заменит текущий черновик. Продолжить?"))return;try{await clearDraft();state.editId=null;state.readOnly=false;state.draft=fresh();state.goalSearch="";nav("form")}catch(e){showError(e)}}
function validate(v){const missing=[];for(const [k,n] of [["teacher","педагог"],["subject","предмет"],["className","класс"],["date","дата"],["topic","тема урока"],["objective","цель урока"],["visitor","ФИО посетившего"],["position","должность"]])if(!String(v[k]||"").trim())missing.push(n);if(!v.goals.length)missing.push("цель посещения");if(!complete(v))missing.push("все 10 критериев");if(!v.conclusion.trim()||!v.recommendations.trim())missing.push("вывод и рекомендации");if(missing.length){toast("Заполните: "+missing.join(", ")+".");return false}return true}
async function saveVisit(btn){if(state.readOnly)return;autoGenerate();if(!validate(state.draft))return;btn.disabled=true;try{const existing=state.visits.find(x=>x.id===state.editId),uid=mode==="demo"?"local":user.uid;const vid=state.editId||id();const v={...structuredClone(state.draft),id:vid,owner:existing?.owner||uid,createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};if(mode==="demo"){state.visits=[...state.visits.filter(x=>x.id!==vid),v];putLocal("visits",state.visits)}else await api.saveVisit(vid,v);state.editId=vid;state.draft=v;await clearDraft();toast("Карта сохранена в архиве.");updateFormParts()}catch(e){showError(e)}finally{btn.disabled=false}}
function openVisit(vid){const v=state.visits.find(x=>x.id===vid);if(!v)return;if(state.dirty&&!state.readOnly&&!confirm("Открытие карты заменит текущий черновик. Продолжить?"))return;clearDraft().then(()=>{state.draft=structuredClone(v);state.editId=vid;state.readOnly=mode==="firebase"&&v.owner!==user.uid;state.goalSearch="";nav("form");if(state.readOnly)$$("#main input,#main select,#main textarea,#main [data-action=score],#main [data-action=generate],#main [data-action=ai],#main [data-action=customGoal],#main [data-action=removeGoal]").forEach(e=>e.disabled=true)}).catch(showError)}
function filtered(){const f=state.filter;return sorted(state.visits.filter(x=>(!f.q||[x.teacher,x.subject,x.topic,x.visitor].join(" ").toLowerCase().includes(f.q.toLowerCase()))&&(!f.teacher||f.teacher===x.teacher)&&(!f.subject||f.subject===x.subject)&&(!f.className||f.className===x.className)&&(!f.goal||x.goals.some(g=>g.id===f.goal))&&(!f.from||x.date>=f.from)&&(!f.to||x.date<=f.to)))}
function filterOptions(k,label,key,values){return `<label>${label}<select data-filter="${k}">${optionList(values,state.filter[key],"Все")}</select></label>`}
function filtersHtml(){return `<div class="filters"><label>Поиск<input data-filter="q" placeholder="Педагог, тема…" value="${esc(state.filter.q)}"></label>${filterOptions("teacher","Педагог","teacher",[...new Set([...state.directories.teachers,...state.visits.map(x=>x.teacher)])])}${filterOptions("subject","Предмет","subject",[...new Set(state.visits.map(x=>x.subject))])}${filterOptions("className","Класс","className",[...new Set(state.visits.map(x=>x.className))])}<label>Цель посещения<select data-filter="goal"><option value="">Все</option>${[...new Map([...state.directories.goals,...state.visits.flatMap(x=>x.goals)].map(x=>[x.id,x])).values()].map(g=>`<option value="${esc(g.id)}" ${state.filter.goal===g.id?"selected":""}>${esc(g.text)}</option>`).join("")}</select></label><label>С даты<input type="date" data-filter="from" value="${esc(state.filter.from)}"></label><label>По дату<input type="date" data-filter="to" value="${esc(state.filter.to)}"></label></div>`}
function archiveResults(v){return `<div class="section-head"><h2>Найдено карт: ${v.length}</h2><div class="row-buttons"><button class="secondary small" data-action="resetFilters">Сбросить фильтры</button><button class="secondary small" data-action="csv">Скачать CSV</button></div></div>${v.length?`<div class="table-wrap"><table><thead><tr><th>Дата</th><th>Педагог</th><th>Предмет / класс</th><th>Тема урока</th><th>Балл</th><th>Посетил(а)</th><th>Действия</th></tr></thead><tbody>${v.map(x=>`<tr><td>${fmtDate(x.date)}</td><td><strong>${esc(x.teacher)}</strong></td><td>${esc(x.subject)}<span class="small-text muted">${esc(x.className)}</span></td><td>${esc(x.topic)}</td><td>${scoreTag(x)}</td><td>${esc(x.visitor)}</td><td><div class="row-buttons"><button class="secondary small" data-action="open" data-id="${esc(x.id)}">Открыть</button><button class="secondary small" data-action="archiveWord" data-id="${esc(x.id)}">Word</button>${mode==="demo"||x.owner===user?.uid?`<button class="danger small" data-action="delete" data-id="${esc(x.id)}">Удалить</button>`:""}</div></td></tr>`).join("")}</tbody></table></div>`:empty("Нет карт, соответствующих фильтрам")}`}
function bars(v){return D.criteria.map((x,i)=>{let a=v.length?v.reduce((s,y)=>s+y.scores[i],0)/v.length:0;return `<div class="bar-row"><span>${esc(x.short)}</span><div class="bar-track"><i style="width:${a*50}%"></i></div><strong>${v.length?a.toFixed(1).replace(".",","):"—"}</strong></div>`}).join("")}
function analyticsResults(v){const per=[...new Set(v.map(x=>x.teacher))].map(t=>{let a=v.filter(x=>x.teacher===t);return {t,n:a.length,avg:a.reduce((s,x)=>s+sum(x),0)/a.length}}).sort((a,b)=>a.t.localeCompare(b.t,"ru"));const months=[...new Set(v.map(x=>x.date.slice(0,7)))].sort().map(m=>{let a=v.filter(x=>x.date.startsWith(m));return {m,n:a.length,avg:a.reduce((s,x)=>s+sum(x),0)/a.length}});return metrics(v)+`<div class="grid dashboard-grid"><section class="card"><h2>Средние баллы по критериям</h2>${v.length?bars(v):empty("Нет данных для анализа")}</section><section class="card"><h2>Динамика по месяцам</h2>${months.length?months.map(x=>`<div class="bar-row"><span>${x.m.split("-").reverse().join(".")} (${x.n})</span><div class="bar-track"><i style="width:${x.avg*5}%"></i></div><strong>${x.avg.toFixed(1)}</strong></div>`).join(""):empty("Нет данных")}</section></div><section class="card" style="margin-top:18px"><div class="section-head"><h2>Посещения по педагогам</h2><button class="secondary small" data-action="report">Скачать справку Word</button></div>${per.length?`<div class="table-wrap"><table><thead><tr><th>Педагог</th><th>Посещено уроков</th><th>Средний балл (из 20)</th></tr></thead><tbody>${per.map(x=>`<tr><td>${esc(x.t)}</td><td>${x.n}</td><td>${x.avg.toFixed(1).replace(".",",")}</td></tr>`).join("")}</tbody></table></div>`:empty("Нет посещений")}</section>`}
function renderArchive(anal){return head(anal?"Аналитика посещений":"Архив посещений",anal?"Оценки, динамика и обобщение наблюдений за выбранный период.":"Найдите, откройте и выгрузите ранее оформленные карты.")+`<section class="card" style="margin-bottom:18px">${filtersHtml()}<button class="secondary small" data-action="resetFilters">Сбросить фильтры</button></section><div id="results">${anal?analyticsResults(filtered()):'<section class="card">'+archiveResults(filtered())+'</section>'}</div>`}
function refreshResults(){const el=$("#results");if(el)el.innerHTML=state.page==="analytics"?analyticsResults(filtered()):'<section class="card">'+archiveResults(filtered())+'</section>'}
const dirNames={teachers:"Педагоги",subjects:"Учебные предметы",classes:"Классы",types:"Типы уроков",resources:"Ресурсы",goals:"Цели посещения"};
function renderDirectories(){return head("Справочники","Добавляйте, редактируйте и удаляйте варианты выбора. Педагог, предмет и класс выбираются независимо.")+`<div class="grid dir-grid">${Object.keys(dirNames).map(k=>`<section class="card"><div class="section-head"><h2>${dirNames[k]}</h2><span class="tag">${state.directories[k].length}</span></div><div class="inline-add"><input id="add-${k}" placeholder="${k==="teachers"?"Фамилия Имя Отчество":"Новая запись"}"><button class="primary small" data-action="addDir" data-key="${k}">Добавить</button></div>${k==="teachers"?'<details><summary class="small-text">Добавить список педагогов</summary><textarea id="bulkTeachers" rows="4" placeholder="Один педагог в каждой строке"></textarea><button class="secondary small" data-action="bulkTeachers">Добавить список</button></details><details style="margin-top:8px"><summary class="small-text">Импорт справочника из расписания</summary><label>Файл JSON<input type="file" id="rosterFile" accept=".json,application/json"></label><button class="secondary small" data-action="importRoster">Загрузить справочник</button><p class="small-text muted">Существующие записи не удаляются. Для общего журнала импортируйте после входа в Firebase.</p></details>':""}${k==="goals"?'<input id="goalProgram" placeholder="Программа наблюдения (необязательно)">':""}<div class="dir-list">${state.directories[k].map((o,i)=>`<div class="dir-row"><span>${esc(k==="goals"?o.text:o)}${k==="goals"?`<small class="muted" style="display:block">${esc(o.group||"Пользовательские цели")}</small>`:""}${k==="teachers"&&assignment(o)?`<small class="muted" style="display:block">${esc([assignment(o).classes?.join(", "),assignment(o).note].filter(Boolean).join(" · ")||"Классы не заданы")}</small>`:""}</span><div class="row-buttons"><button class="secondary small" data-action="editDir" data-key="${k}" data-index="${i}" aria-label="Редактировать запись">Изм.</button>${k==="teachers"?`<button class="secondary small" data-action="editAssignment" data-index="${i}">Классы</button>`:""}<button class="danger small" data-action="deleteDir" data-key="${k}" data-index="${i}" aria-label="Удалить запись">×</button></div></div>`).join("")||'<p class="muted small-text">Справочник пуст.</p>'}</div></section>`).join("")}</div>`}
async function saveDirectories(val){if(mode==="demo")putLocal("directories",val);else await api.saveDirectories(val);state.directories=val;render();toast("Справочник обновлён")}
function accessRows(){
  const data=state.access;if(!data)return [];
  const byId=new Map();
  for(const a of data.admins)byId.set(a.uid,{uid:a.uid,active:a.active===true,email:a.email||"",hasAdmin:true});
  for(const r of data.requests)byId.set(r.uid,{...byId.get(r.uid),uid:r.uid,email:r.email,createdAt:r.createdAt,status:r.status,hasRequest:true});
  for(const uid of data.managers)byId.set(uid,{...byId.get(uid),uid,manager:true});
  return [...byId.values()].map(row=>({...row,label:row.manager?"Управляющий":row.active?"Доступ открыт":row.status==="pending"?"Ожидает решения":row.status==="rejected"?"Отклонена":"Доступ закрыт",email:row.uid===user?.uid?user.email:row.email})).sort((a,b)=>Number(b.status==="pending"&&!b.active)-Number(a.status==="pending"&&!a.active)||(a.email||a.uid).localeCompare(b.email||b.uid,"ru"));
}
function renderUsers(){
  if(!state.canManage)return "";
  const rows=accessRows(),pending=rows.filter(x=>x.status==="pending"&&!x.active&&!x.manager).length,active=rows.filter(x=>x.active).length;
  const disabled=state.accessBusy?"disabled":"";
  const date=r=>{try{return r.createdAt?.toDate?.().toLocaleString("ru-RU",{timeZone:"Europe/Minsk"})||"—"}catch{return "—"}};
  return head("Управление пользователями","Подтверждайте заявки представителей администрации и при необходимости закрывайте доступ к общему журналу.",`<button class="secondary" data-action="refreshAccess" ${disabled}>Обновить список</button>`)+
    `<div class="grid metrics"><div class="card metric"><div class="metric-label">Ожидают подтверждения</div><div class="metric-value">${pending}</div></div><div class="card metric"><div class="metric-label">Доступ открыт</div><div class="metric-value">${active}</div></div></div><div class="notice">Перед подтверждением убедитесь, что адрес принадлежит сотруднику администрации. Одобрение открывает доступ к общему архиву. Закрытие доступа не удаляет созданные карты.</div>`+
    (state.accessError?`<div class="notice">${esc(state.accessError)}</div>`:"")+
    (state.accessBusy?'<p role="status">Загрузка…</p>':"")+
    `<section class="card"><div class="section-head"><h2>Учётные записи и заявки</h2></div>${state.access?(rows.length?`<div class="table-scroll" style="overflow-x:auto"><table><thead><tr><th>Электронная почта / UID</th><th>Дата заявки</th><th>Статус</th><th>Действия</th></tr></thead><tbody>${rows.map(r=>`<tr><td><strong>${esc(r.email||"Адрес не указан")}</strong><div class="small-text muted" style="overflow-wrap:anywhere">${esc(r.uid)}</div></td><td>${esc(date(r))}</td><td><span class="tag ${r.active?"":r.status==="pending"?"mid":"low"}">${esc(r.label)}</span></td><td>${r.manager||r.uid===user?.uid?'<span class="muted">Защищён</span>':r.active?`<button class="secondary small" data-action="reviewAccess" data-key="revoke" data-id="${esc(r.uid)}" ${disabled}>Закрыть доступ</button>`:`<button class="primary small" data-action="reviewAccess" data-key="approve" data-id="${esc(r.uid)}" ${disabled}>${r.status==="pending"?"Одобрить":"Открыть доступ"}</button>${r.status==="pending"?` <button class="secondary small" data-action="reviewAccess" data-key="reject" data-id="${esc(r.uid)}" ${disabled}>Отклонить</button>`:""}`}</td></tr>`).join("")}</tbody></table></div>`:empty("Заявок пока нет")):""}</section>`;
}
async function refreshAccess(){
  if(!state.canManage||state.accessBusy)return;
  const epoch=authEpoch;state.accessBusy=true;state.accessError="";if(state.page==="users")render();
  try{const data=await api.loadAccess();if(epoch===authEpoch)state.access=data;}
  catch(e){if(epoch===authEpoch){state.access=null;state.accessError="Не удалось загрузить список. Проверьте подключение и права управляющего.";console.error(e)}}
  finally{if(epoch===authEpoch){state.accessBusy=false;if(state.page==="users")render()}}
}
async function reviewAccess(uid,action){
  if(!state.canManage||state.accessBusy||!["approve","reject","revoke"].includes(action))return;
  const row=accessRows().find(x=>x.uid===uid);
  if(!row||row.manager||uid===user?.uid||(action==="approve"&&row.active)||(action==="revoke"&&!row.active)||(action==="reject"&&(row.status!=="pending"||row.active)))return;
  const identity=row.email||row.uid,question={approve:"Открыть доступ к общему журналу и архиву?",reject:"Отклонить заявку?",revoke:"Закрыть доступ к журналу? Сохранённые карты останутся в архиве."}[action];
  if(!confirm(identity+"\n\n"+question))return;
  const epoch=authEpoch;state.accessBusy=true;state.accessError="";render();
  try{await api.reviewAccess(uid,action);if(epoch===authEpoch)toast({approve:"Доступ открыт.",reject:"Заявка отклонена.",revoke:"Доступ закрыт."}[action]);}
  catch(e){if(epoch===authEpoch)showError(e)}
  finally{if(epoch===authEpoch){state.accessBusy=false;await refreshAccess()}}
}
function renderProfile(){const p=state.profile;return head("Профиль посетившего урок","Эти данные будут автоматически подставляться в новые карты.")+`<section class="card" style="max-width:730px"><form id="profileForm" class="form-stack"><label>ФИО<input name="name" value="${esc(p.name)}" required></label><label>Должность<input name="position" value="${esc(p.position)}" required></label><label>Учреждение образования<input name="institution" value="${esc(p.institution)}"></label><button class="primary" type="submit">Сохранить профиль</button></form>${mode==="demo"?'<div class="notice" style="margin-top:18px">Данные демонстрации сохраняются только в этом браузере. Не используйте демонстрационный режим для реальных персональных данных.</div>':""}</section>`}
function exportCurrent(type){if(!state.readOnly&&(!state.draft.conclusion||!state.draft.recommendations))autoGenerate();if(!validate(state.draft))return;const v=structuredClone(state.draft);if(type==="word")window.LessonExport.word(v);else if(type==="pdf")window.LessonExport.pdf(v).catch(showError);else if(type==="print")window.LessonExport.print(v);else {$("#modalContent").innerHTML=`<div class="section-head"><h2>Предварительный просмотр</h2><button class="secondary small" data-action="closeModal">Закрыть</button></div>`+window.LessonExport.html(v);$("#modal").showModal()}}
const aiLimits={subject:120,topic:350,objective:1000,lessonType:120,customGoals:500,observations:1600,plan:2400};
const aiClean=(v,max)=>String(v??'').trim().slice(0,max);
function aiContext(v){return {subject:aiClean(v.subject,aiLimits.subject),topic:aiClean(v.topic,aiLimits.topic),objective:aiClean(v.objective,aiLimits.objective),lessonType:aiClean(v.lessonType,aiLimits.lessonType),customGoals:aiClean(v.goals.filter(g=>!D.goals.some(x=>x.id===g.id)).map(g=>g.text).join('; '),aiLimits.customGoals),observations:'',plan:''}}
function aiFingerprint(v){return JSON.stringify([v.subject,v.topic,v.objective,v.lessonType,v.scores,v.goals.map(g=>[g.id,g.text]),v.notes,v.generalNotes,v.lessonOutcome,v.lessonPlan,v.conclusion,v.recommendations])}
function normalizeWords(x){return String(x||'').toLowerCase().replace(/ё/g,'е').match(/[а-яa-z0-9]+/g)||[]}
function shingles(words){const s=new Set();for(let i=0;i+3<words.length;i++)s.add(words.slice(i,i+4).join(' '));return s}
function tooSimilar(a,b){const x=normalizeWords(a),y=normalizeWords(b);if(!x.length||!y.length)return false;if(x.join(' ')===y.join(' '))return true;if(Math.min(x.length,y.length)<20)return false;const sx=shingles(x),sy=shingles(y);let hit=0;for(const k of sx)if(sy.has(k))hit++;return hit/Math.max(1,Math.min(sx.size,sy.size))>=0.68;}
function duplicateResult(res,previous,excludeId){return previous.some(v=>v.id!==excludeId&&(tooSimilar(res.conclusion,v.conclusion)||tooSimilar(res.recommendations,v.recommendations)));}
let aiModalRequest=null;
function refine(){
  if(generationBusy||state.readOnly||mode==='demo'||!window.AI_CONFIG?.enabled)return;
  const v=state.draft;
  if(!complete(v)){toast('Оцените все десять критериев.');return}
  if(!v.subject?.trim()||!v.topic?.trim()||!v.objective?.trim()||!v.goals.length){toast('Для индивидуального вывода заполните предмет, тему урока, учебную цель и выберите цель посещения.');return}
  const c=aiContext(v);aiModalRequest={draft:v,fingerprint:aiFingerprint(v)};
  const field=(k,label,rows=2)=>`<label style="margin-bottom:9px">${label}<textarea id="ai-context-${k}" rows="${rows}" maxlength="${aiLimits[k]}">${esc(c[k])}</textarea></label>`;
  $('#modalContent').innerHTML=`<div class="section-head"><h2>Индивидуальный вывод с ИИ</h2><button class="secondary small" data-action="closeModal">Закрыть</button></div><p class="notice">Проверьте данные перед передачей Qwen. ФИО, класс, дата, исходные примечания, план и архив автоматически не передаются. Не включайте персональные сведения о педагогах и учащихся.</p><p class="small-text muted">Баллы (10 критериев) и встроенные методические цели будут добавлены автоматически. Поля ниже можно дополнить или обезличить; исходная карта не изменится.</p>${field('subject','Предмет',1)}${field('topic','Тема урока',2)}${field('objective','Цель / планируемые результаты',3)}${field('lessonType','Тип урока (при необходимости)',1)}${field('customGoals','Дополнительные цели посещения (при необходимости)',2)}${String(v.lessonPlan||'').trim()?'<button class="secondary small" data-action="copyAIPlan" style="margin-bottom:8px">Подставить фрагменты плана для проверки</button>':''}${field('plan','Обезличенные фрагменты плана (только запланированное, необязательно)',4)}<p class="small-text muted">Не включайте личные данные. Фрагменты плана должны описывать только запланированные действия, а не фактические наблюдения.</p><button class="secondary small" data-action="copyAIObservations" style="margin-bottom:8px">Подставить примечания из карты для проверки</button>${field('observations','Обезличенные факты наблюдения (необязательно)',4)}<p class="small-text muted">Например: учащиеся самостоятельно сформулировали вывод в парах; обратная связь предоставлялась по готовому образцу. Добавляйте только то, что действительно наблюдали, без имён.</p><div class="row-buttons"><button class="primary" data-action="confirmAI">Сформировать индивидуальный вывод</button><button class="secondary" data-action="closeModal">Отмена</button></div>`;
  $('#modal').showModal();
}
async function confirmAI(){
  if(generationBusy||state.readOnly||!aiModalRequest)return;
  const req=aiModalRequest,v=state.draft;
  if(req.draft!==v||req.fingerprint!==aiFingerprint(v)){aiModalRequest=null;$('#modal').close();toast('Карта изменилась. Откройте формирование ИИ снова.');return}
  const context=Object.fromEntries(Object.entries(aiLimits).map(([k,max])=>[k,aiClean($(`#ai-context-${k}`)?.value,max)]));
  if(!context.subject||!context.topic||!context.objective){toast('В контексте нужны предмет, тема и учебная цель.');return}
  const combined=Object.values(context).join(' ');const chosenName=String(v.teacher||'').trim();
  if(/[^\s@]+@[^\s@]+\.[^\s@]+/.test(combined)||/\+?\d[\d()\s-]{8,}\d/.test(combined)||(chosenName.length>4&&combined.toLowerCase().includes(chosenName.toLowerCase()))){toast('Уберите контактные данные и ФИО из текста для ИИ.');return}
  aiModalRequest=null;$('#modal').close();generationBusy=true;const b=$('[data-action="ai"]');if(b){b.disabled=true;b.textContent='Формирование…'}
  try{
    const input={scores:[...v.scores],goalTypes:v.goals.filter(g=>D.goals.some(x=>x.id===g.id)).map(g=>g.id),context,variant:Math.floor(Math.random()*1000000)};
    const prior=aiFingerprint(v),res=await api.refine(input);
    if(v!==state.draft||prior!==aiFingerprint(v)){toast('Карта изменилась во время генерации. Сохранены ваши изменения; при необходимости повторите запрос.');return;}
    if(typeof res.conclusion!=='string'||typeof res.recommendations!=='string'||!res.conclusion.trim()||!res.recommendations.trim())throw Error('Некорректный ответ ИИ');
    const sameDraft=v.manualText&&(tooSimilar(res.conclusion,v.conclusion)||tooSimilar(res.recommendations,v.recommendations));
    if(sameDraft||duplicateResult(res,state.visits,state.editId)){toast('Получился текст, похожий на ранее сформированный. Текст карты не заменён. Уточните наблюдения и повторите через 30 секунд.');return}
    Object.assign(v,res,{manualText:true});const warning=$('#summaryReview');if(warning)warning.hidden=true;
    for(const k of ['conclusion','recommendations']){let el=$(`[data-field="${k}"]`);if(el)el.value=v[k]}
    touch();toast('Индивидуальный вариант готов. Проверьте соответствие наблюдениям.');
  }catch(e){showError(e)}finally{generationBusy=false;const btn=$('[data-action="ai"]');if(btn){btn.disabled=false;btn.textContent='Индивидуальный вывод с ИИ'}}
}
document.addEventListener("click",async e=>{const b=e.target.closest("button");if(!b)return;if(b.dataset.page){nav(b.dataset.page);return}if(b.id==="menu"){const open=$(".sidebar").classList.toggle("open");b.setAttribute("aria-expanded",open);return}const a=b.dataset.action;if(!a)return;const k=b.dataset.key,i=Number(b.dataset.index),vid=b.dataset.id;try{switch(a){
case "refreshAccess":await refreshAccess();break;case "reviewAccess":await reviewAccess(vid,k);break;case "new":await newCard();break;case "score":if(state.readOnly)return;state.draft.scores[i]=Number(b.dataset.score);document.getElementById("criterion-"+i).outerHTML=criterionHtml(D.criteria[i],i);autoGenerate();updateFormParts();touch();break;
case "jump":document.getElementById("criterion-"+i)?.scrollIntoView({behavior:"smooth",block:"center"});break;
case "removeGoal":if(state.readOnly)return;state.draft.goals=state.draft.goals.filter(g=>g.id!==vid);autoGenerate();updateGoals();touch();break;
case "customGoal":if(state.readOnly)return;{const val=$("#customGoal").value.trim();if(!val)return;state.draft.goals.push({id:id(),text:val,program:"",focus:[],group:"Пользовательские цели"});$("#customGoal").value="";autoGenerate();updateGoals();touch();break}
case "generate":if(state.readOnly)return;if(state.draft.manualText&&!confirm("Заменить отредактированные вывод и рекомендации новым текстом без ИИ?"))return;if(complete(state.draft))state.draft.bankVariant=((Number(state.draft.bankVariant)||0)+1)%1000000;if(autoGenerate(true)){touch();toast("Связный вывод и рекомендации сформированы.")}break;
case "ai":refine();break;case "copyAIPlan":{if(!aiModalRequest||aiModalRequest.draft!==state.draft)break;const v=state.draft;const sections=window.LessonPlan.excerpts(v.lessonPlan,v.goals,8,270);const text=sections.length?sections.map(x=>"• "+x).join("\n"):String(v.lessonPlan||'');$('#ai-context-plan').value=aiClean(text,aiLimits.plan);toast("Проверьте фрагменты и удалите личные сведения перед отправкой.");break;}case "copyAIObservations":{if(!aiModalRequest||aiModalRequest.draft!==state.draft)break;const v=state.draft;const texts=[...(v.notes||[]).map((n,i)=>String(n||'').trim()?D.criteria[i].short+': '+n:''),v.lessonOutcome?'Планируемые результаты: '+v.lessonOutcome:'',v.generalNotes?'Общие наблюдения: '+v.generalNotes:''].filter(Boolean).join('\n');$('#ai-context-observations').value=aiClean(texts,aiLimits.observations);toast('Проверьте и удалите личные сведения перед отправкой.');break;}case "confirmAI":await confirmAI();break;case "save":await saveVisit(b);break;case "draft":if(!state.readOnly){state.dirty=true;await persistDraft();toast("Черновик сохранён")}break;
case "word":case "pdf":case "print":case "preview":exportCurrent(a);break;case "closeModal":aiModalRequest=null;$("#modal").close();break;
case "open":openVisit(vid);break;
case "archiveWord":{const v=state.visits.find(x=>x.id===vid);if(v)window.LessonExport.word(v);break}
case "delete":if(confirm("Удалить карту посещения? Это действие нельзя отменить.")){if(mode==="demo"){state.visits=state.visits.filter(x=>x.id!==vid);putLocal("visits",state.visits);render()}else await api.deleteVisit(vid);if(state.editId===vid){state.editId=null;state.draft=fresh();await clearDraft()}toast("Карта удалена")}break;
case "resetFilters":state.filter={q:"",teacher:"",subject:"",className:"",goal:"",from:"",to:""};render();break;
case "csv":window.LessonExport.csv(filtered());break;
case "report":if(filtered().length)window.LessonExport.report(filtered(),state.profile,state.filter);else toast("Нет карт для формирования справки.");break;
case "addDir":{const val=$("#add-"+k).value.trim();if(!val)return;if(state.directories[k].some(x=>(k==="goals"?x.text:x).toLowerCase()===val.toLowerCase())){toast("Такая запись уже есть.");return}const next=structuredClone(state.directories);next[k].push(k==="goals"?{id:id(),text:val,program:$("#goalProgram").value.trim(),group:"Пользовательские цели",focus:[]}:val);await saveDirectories(next);break}
case "bulkTeachers":{const vals=$("#bulkTeachers").value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),next=structuredClone(state.directories);next.teachers=[...new Set([...next.teachers,...vals])];await saveDirectories(next);break}
case "importRoster":{const input=$("#rosterFile"),file=input?.files?.[0];if(!file){toast("Выберите файл справочника JSON.");return}if(file.size>2000000)throw Error("Файл слишком большой.");const raw=JSON.parse(await file.text()),next=mergedRoster(state.directories,raw);if(!confirm("Импортировать список педагогов, классов и предметов? Сохранённые карты останутся без изменений."))return;await saveDirectories(next);toast("Справочник импортирован.");break}
case "editAssignment":{const name=state.directories.teachers[i],a=assignment(name)||{classes:[],note:""},text=prompt("Классы через запятую. Доступные: "+state.directories.classes.join(", "),a.classes.join(", "));if(text===null)return;const classes=[...new Set(text.split(",").map(x=>x.trim().toUpperCase()).filter(Boolean))];if(classes.some(x=>!state.directories.classes.includes(x))){toast("Сначала добавьте отсутствующие классы в справочник.");return}const note=prompt("Должность или примечание (необязательно)",a.note);if(note===null)return;const next=structuredClone(state.directories);next.teacherAssignments={...next.teacherAssignments,[name]:{classes,note:note.trim().slice(0,1000)}};await saveDirectories(next);break}
case "deleteDir":if(confirm("Удалить вариант из справочника? В сохранённых картах он останется.")){const next=structuredClone(state.directories),old=next[k][i];next[k].splice(i,1);if(k==="teachers")delete next.teacherAssignments[old];if(k==="classes")for(const a of Object.values(next.teacherAssignments))a.classes=a.classes.filter(x=>x!==old);await saveDirectories(next)}break;
case "editDir":{const next=structuredClone(state.directories),old=next[k][i],val=prompt("Новое название",k==="goals"?old.text:old);if(!val?.trim())return;if(k==="goals"){old.text=val.trim();const p=prompt("Программа наблюдения",old.program||"");if(p!==null)old.program=p.trim()}else {const name=val.trim();if(next[k].some((x,j)=>j!==i&&x===name)){toast("Такая запись уже есть.");return}next[k][i]=name;if(k==="teachers"&&Object.hasOwn(next.teacherAssignments,old)){next.teacherAssignments={[name]:next.teacherAssignments[old],...Object.fromEntries(Object.entries(next.teacherAssignments).filter(([x])=>x!==old))}}if(k==="classes")for(const a of Object.values(next.teacherAssignments))a.classes=a.classes.map(x=>x===old?name:x)}await saveDirectories(next);break}
}}catch(e){showError(e)}});
document.addEventListener("input",e=>{const el=e.target;if(el.id==="goalSearch"){state.goalSearch=el.value;$("#goalBody").innerHTML=goalBody();return}if(el.dataset.filter){state.filter[el.dataset.filter]=el.value;refreshResults();return}if(state.page!=="form"||state.readOnly)return;if(el.dataset.field!==undefined){const key=el.dataset.field;if(key==="lessonPlan"&&el.value.length>50000){el.value=state.draft.lessonPlan||"";toast("Максимум 50 000 символов.");return;}state.draft[key]=el.value;if(key==="lessonPlan")updatePlanCount();if(key==="teacher")updateClassHint();if(["conclusion","recommendations"].includes(key))state.draft.manualText=true;else if(["subject","topic","objective","lessonType","generalNotes","lessonOutcome","lessonPlan"].includes(key))autoGenerate();touch()}else if(el.dataset.note!==undefined){state.draft.notes[Number(el.dataset.note)]=el.value;autoGenerate();touch()}});
document.addEventListener("change",e=>{const el=e.target;if(state.page!=="form"||state.readOnly)return;if(el.id==="lessonPlanFile"){void importLessonPlan(el);return;}if(el.dataset.goal){const g=state.directories.goals.find(x=>x.id===el.dataset.goal);if(el.checked&&g&&!state.draft.goals.some(x=>x.id===g.id))state.draft.goals.push(structuredClone(g));if(!el.checked)state.draft.goals=state.draft.goals.filter(x=>x.id!==el.dataset.goal);autoGenerate();updateGoals();touch()}else if(el.dataset.resource){state.draft.resources=el.checked?[...new Set([...state.draft.resources,el.dataset.resource])]:state.draft.resources.filter(x=>x!==el.dataset.resource);touch()}});
document.addEventListener("submit",async e=>{if(e.target.id!=="profileForm")return;e.preventDefault();let p=Object.fromEntries(new FormData(e.target));try{if(mode==="demo")putLocal("profile",p);else await api.saveProfile(user.uid,p);state.profile=p;if(state.draft&&!state.dirty&&!state.editId)Object.assign(state.draft,{visitor:p.name,position:p.position,institution:p.institution});$("#profileName").textContent=p.name;toast("Профиль сохранён")}catch(e){showError(e)}});
window.addEventListener("beforeunload",()=>{if(mode==="demo"&&state.dirty&&!state.readOnly){try{putLocal("draft",{draft:state.draft,editId:state.editId})}catch{}}});
init();
