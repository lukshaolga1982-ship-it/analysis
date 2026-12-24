const BASE="https://www.gstatic.com/firebasejs/10.14.1/";
export async function connectFirebase(config) {
  const [a,u,f]=await Promise.all([import(BASE+"firebase-app.js"),import(BASE+"firebase-auth.js"),import(BASE+"firebase-firestore.js")]);
  const app=a.initializeApp(config), auth=u.getAuth(app),db=f.getFirestore(app);
  await u.setPersistence(auth,u.browserSessionPersistence);
  const ref=(col,id)=>f.doc(db,col,id);
  return {
    watchAuth:cb=>u.onAuthStateChanged(auth,cb),
    login:(email,password)=>u.signInWithEmailAndPassword(auth,email,password),
    register:(email,password)=>u.createUserWithEmailAndPassword(auth,email,password),
    logout:()=>u.signOut(auth),
    reset:email=>u.sendPasswordResetEmail(auth,email),
    authorized:async uid=>{const doc=await f.getDoc(ref("admins",uid));return doc.exists() && doc.data().active===true},
    requestAccess:async current=>{
      if(auth.currentUser?.uid!==current.uid||!current.email)throw Error("Требуется вход с электронной почтой.");
      return f.runTransaction(db,async tx=>{
        const r=ref("accessRequests",current.uid),snap=await tx.get(r);
        if(snap.exists())return snap.data().status;
        tx.set(r,{email:current.email,createdAt:f.serverTimestamp(),status:"pending"});
        return "pending";
      });
    },
    canManage:async uid=>{const s=await f.getDoc(ref("accessManagers",uid));return s.exists()&&s.data().active===true},
    loadAccess:async()=>{
      const [requests,admins,managers]=await Promise.all([f.getDocs(f.collection(db,"accessRequests")),f.getDocs(f.collection(db,"admins")),f.getDocs(f.collection(db,"accessManagers"))]);
      return {requests:requests.docs.map(s=>({...s.data(),uid:s.id})),admins:admins.docs.map(s=>({...s.data(),uid:s.id})),managers:managers.docs.map(s=>s.id)};
    },
    reviewAccess:async(uid,action)=>{
      const actor=auth.currentUser?.uid;
      if(!actor||!uid||uid===actor||!["approve","reject","revoke"].includes(action))throw Error("Действие недоступно.");
      await f.runTransaction(db,async tx=>{
        const ar=ref("admins",uid),rr=ref("accessRequests",uid),mr=ref("accessManagers",uid);
        const [a,r,m]=await Promise.all([tx.get(ar),tx.get(rr),tx.get(mr)]);
        if(m.exists())throw Error("Управляющий аккаунт защищён от изменений.");
        if(action==="approve"){
          if(!a.exists()&&!r.exists())throw Error("Заявка не найдена.");
          tx.set(ar,{active:true},{merge:true});
        }else if(action==="revoke"){
          if(!a.exists()||a.data().active!==true)throw Error("Активный доступ не найден.");
          tx.update(ar,{active:false});
        }else if(!r.exists()||a.data()?.active===true||r.data().status!=="pending")throw Error("Заявка уже рассмотрена.");
        if(r.exists())tx.update(rr,{status:{approve:"approved",reject:"rejected",revoke:"revoked"}[action],reviewedAt:f.serverTimestamp(),reviewedBy:actor});
      });
    },
    watchAccess:(uid,cb,err)=>f.onSnapshot(ref("admins",uid),s=>cb(s.exists()&&s.data().active===true),err),
    load:async uid=>{
      const [dirs,profile,draft,visits]=await Promise.all([f.getDoc(ref("settings","directories")),f.getDoc(ref("profiles",uid)),f.getDoc(ref("drafts",uid)),f.getDocs(f.collection(db,"visits"))]);
      return {directories:dirs.exists()?dirs.data():null,profile:profile.exists()?profile.data():null,draft:draft.exists()?draft.data():null,visits:visits.docs.map(s=>({...s.data(),id:s.id}))};
    },
    watchVisits:(cb,err)=>f.onSnapshot(f.collection(db,"visits"),s=>cb(s.docs.map(x=>({...x.data(),id:x.id}))),err),
    watchDirectories:(cb,err)=>f.onSnapshot(ref("settings","directories"),s=>{if(s.exists())cb(s.data())},err),
    saveDirectories:value=>f.setDoc(ref("settings","directories"),value),
    saveProfile:(uid,value)=>f.setDoc(ref("profiles",uid),value),
    saveDraft:(uid,value)=>f.setDoc(ref("drafts",uid),value),
    clearDraft:uid=>f.deleteDoc(ref("drafts",uid)),
    saveVisit:(id,value)=>f.setDoc(ref("visits",id),value),
    deleteVisit:id=>f.deleteDoc(ref("visits",id)),
    refine:async payload=>{
      const current=auth.currentUser, endpoint=window.AI_CONFIG?.workerUrl;
      if(!current||!endpoint)throw Error("ИИ не настроен или требуется вход.");
      const url=new URL(endpoint);
      if(url.protocol!=="https:"||!url.hostname.endsWith(".workers.dev")||url.username||url.password||url.search||url.hash)throw Error("Некорректный адрес сервиса ИИ.");
      const token=await current.getIdToken();
      const r=await fetch(url.origin+"/refine",{method:"POST",headers:{"Content-Type":"text/plain;charset=UTF-8"},body:JSON.stringify({token,scores:payload.scores,goalTypes:payload.goalTypes,context:payload.context,variant:payload.variant}),redirect:"error",signal:AbortSignal.timeout(70000)});
      const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(typeof data.error==="string"?data.error:"ИИ временно недоступен.");return data;
    }
  };
}
