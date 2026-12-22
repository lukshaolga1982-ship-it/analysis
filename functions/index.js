const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const methodology = require("./methodology.json");
initializeApp();
const key = defineSecret("OPENAI_API_KEY");
exports.refineConclusion = onCall({region:"europe-west1",secrets:[key],timeoutSeconds:60,maxInstances:3}, async req => {
  const uid=req.auth?.uid;
  if(!uid)throw new HttpsError("unauthenticated","Требуется вход.");
  const db=getFirestore(), member=await db.doc("admins/"+uid).get();
  if(member.data()?.active!==true)throw new HttpsError("permission-denied","Нет доступа.");
  const scores=req.data?.scores,goalTypes=req.data?.goalTypes;
  if(!Array.isArray(scores)||scores.length!==10||!scores.every(x=>[0,1,2].includes(x))||!Array.isArray(goalTypes)||goalTypes.length>26)throw new HttpsError("invalid-argument","Неверные оценки или цели.");
  // No user text is forwarded to an external model. Only fixed methodology and numeric scores.
  const total=scores.reduce((a,b)=>a+b,0);
  const criteria=methodology.criteria.map((c,i)=>({parameter:c.name,score:scores[i],description:c.descriptions[scores[i]],recommendation:scores[i]<2?c.rec[scores[i]]:""}));
  const goals=methodology.goals.filter(g=>goalTypes.includes(g.id)).map(g=>g.text);
  const now=Date.now(),day=new Date(now).toISOString().slice(0,10),limitRef=db.doc("aiLimits/"+uid);
  await db.runTransaction(async tx=>{
    const s=await tx.get(limitRef),d=s.data()||{},count=d.day===day?d.count||0:0;
    if(now-(d.last||0)<15000||count>=30)throw new HttpsError("resource-exhausted","Лимит запросов ИИ: до 30 в сутки, интервал 15 секунд.");
    tx.set(limitRef,{day,count:count+1,last:now});
  });
  const result=await fetch("https://api.openai.com/v1/chat/completions",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+key.value()},body:JSON.stringify({
    model:"gpt-4.1-mini",response_format:{type:"json_object"},temperature:0.3,max_tokens:1300,
    messages:[
      {role:"system",content:"Ты методический редактор. По рубрике наблюдения одного урока составь корректный краткий вывод и конкретные рекомендации по совершенствованию, приоритетно учитывая выбранные цели. Не оценивай личность педагога, не делай кадровых выводов, не меняй баллы, не выдумывай события, результаты учащихся или факты. Ссылайся только на переданные дескрипторы и баллы. Не утверждай достижение целей посещения. Ответ только JSON с двумя строками conclusion и recommendations; рекомендации нумерованным списком."},
      {role:"user",content:JSON.stringify({total,maximum:20,criteria,goals})}
    ]
  }),signal:AbortSignal.timeout(45000)});
  if(!result.ok)throw new HttpsError("unavailable","Сервис ИИ недоступен. Используйте банк формулировок.");
  let content;
  try {const json=await result.json();content=JSON.parse(json.choices[0].message.content)}catch{throw new HttpsError("internal","Не удалось обработать ответ ИИ.");}
  if(typeof content.conclusion!=="string"||typeof content.recommendations!=="string"||content.conclusion.length>12000||content.recommendations.length>15000||!content.conclusion.trim()||!content.recommendations.trim())throw new HttpsError("internal","Некорректный ответ ИИ.");
  return {conclusion:content.conclusion,recommendations:content.recommendations};
});
