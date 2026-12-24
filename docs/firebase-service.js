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
