(() => {
"use strict";
const MAX_TEXT=50000, MAX_FILE=10*1024*1024, MAX_XML=4*1024*1024;
const error=(msg)=>{throw new Error(msg)};
const normal=value=>String(value??'').replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').trim();
function checkedText(value){
  const text=normal(value);
  if(!text)error('В файле не найден читаемый текст. Вставьте текст плана вручную.');
  if(text.length>MAX_TEXT)error('Текст плана длиннее 50 000 символов. Сократите его или вставьте нужные фрагменты.');
  return text;
}
function decodeText(bytes){
  if(bytes[0]===255&&bytes[1]===254)return new TextDecoder('utf-16le',{fatal:true}).decode(bytes);
  if(bytes[0]===254&&bytes[1]===255)return new TextDecoder('utf-16be',{fatal:true}).decode(bytes);
  if(bytes.includes(0))error('Файл не является обычным текстовым документом. Используйте DOCX или TXT.');
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{return new TextDecoder('windows-1251').decode(bytes);}
}
async function inflateBounded(data,expected){
  if(typeof DecompressionStream!=='function')error('Этот браузер не поддерживает чтение DOCX. Скопируйте текст плана из Word.');
  let stream;
  try{stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));}
  catch{error('Этот браузер не поддерживает чтение DOCX. Скопируйте текст плана из Word.');}
  const rd=stream.getReader(),chunks=[];let length=0;
  try{
    while(true){const item=await rd.read();if(item.done)break;length+=item.value.length;if(length>MAX_XML||length>expected){await rd.cancel();error('В документе слишком большой объём внутреннего содержимого.');}chunks.push(item.value);}
  }finally{rd.releaseLock();}
  if(length!==expected)error('Не удалось прочитать содержимое DOCX. Возможно, файл повреждён.');
  const out=new Uint8Array(length);let off=0;for(const chunk of chunks){out.set(chunk,off);off+=chunk.length;}
  return out;
}
// Read only the Word body from the ZIP. Never follow external relationships, render HTML or run macros.
async function wordXml(buf){
  const bytes=new Uint8Array(buf),v=new DataView(buf);
  if(bytes.length<22)error('Файл не является корректным DOCX.');
  let end=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){
    if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===bytes.length){end=i;break;}
  }
  if(end<0)error('Не найден каталог DOCX. Проверьте формат файла.');
  const disk=v.getUint16(end+4,true),cdDisk=v.getUint16(end+6,true),diskCount=v.getUint16(end+8,true),count=v.getUint16(end+10,true),size=v.getUint32(end+12,true),start=v.getUint32(end+16,true);
  if(disk||cdDisk||count!==diskCount||count===65535||count>10000||start+size>end)error('Этот формат ZIP не поддерживается. Пересохраните документ в Word как DOCX.');
  let pos=start,entry=null;
  for(let j=0;j<count;j++){
    if(pos+46>start+size||v.getUint32(pos,true)!==0x02014b50)error('Повреждён каталог DOCX.');
    const flags=v.getUint16(pos+8,true),method=v.getUint16(pos+10,true),csize=v.getUint32(pos+20,true),usize=v.getUint32(pos+24,true),nameLen=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true),offset=v.getUint32(pos+42,true),next=pos+46+nameLen+extra+comment;
    if(next>start+size)error('Повреждён каталог DOCX.');
    const name=new TextDecoder('utf-8').decode(bytes.subarray(pos+46,pos+46+nameLen));
    if(name==='word/document.xml'){
      if(entry)error('В документе несколько основных текстовых частей.');
      entry={flags,method,csize,usize,offset};
    }
    pos=next;
  }
  if(!entry)error('В DOCX не найден основной текст документа.');
  const {flags,method,csize,usize,offset}=entry;
  if(flags&1)error('Документ защищён паролем. Вставьте текст вручную.');
  if(usize>MAX_XML||csize>MAX_FILE||offset+30>start||v.getUint32(offset,true)!==0x04034b50)error('Документ повреждён или слишком велик.');
  const nameLen=v.getUint16(offset+26,true),extra=v.getUint16(offset+28,true),dataStart=offset+30+nameLen+extra;
  if(dataStart+csize>start||v.getUint16(offset+8,true)!==method||v.getUint16(offset+6,true)&1)error('Документ повреждён.');
  const data=bytes.subarray(dataStart,dataStart+csize);
  if(method===0&&usize===csize)return new TextDecoder('utf-8',{fatal:true}).decode(data);
  if(method===8)return new TextDecoder('utf-8',{fatal:true}).decode(await inflateBounded(data,usize));
  error('Метод сжатия не поддерживается. Пересохраните документ в формате DOCX.');
}
function xmlText(xml){
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))error('Небезопасная структура XML в документе.');
  const doc=new DOMParser().parseFromString(xml,'application/xml');
  if(doc.getElementsByTagName('parsererror').length||doc.documentElement?.localName!=='document')error('Не удалось прочитать структуру документа Word.');
  const ns=doc.documentElement.namespaceURI;if(ns!=='http://schemas.openxmlformats.org/wordprocessingml/2006/main'&&ns!=='http://purl.oclc.org/ooxml/wordprocessingml/main')error('Неизвестная структура документа Word.');
  const body=doc.getElementsByTagNameNS(ns,'body')[0];if(!body)error('В документе Word нет основного текста.');
  const isExcluded=(node,stop)=>{for(let x=node;x&&x!==stop;x=x.parentElement)if(x.namespaceURI===ns&&['del','moveFrom'].includes(x.localName))return true;return false;};
  const nearestParagraph=node=>{for(let x=node.parentElement;x;x=x.parentElement)if(x.namespaceURI===ns&&x.localName==='p')return x;return null;};
  const lines=[];let total=0;
  for(const p of body.getElementsByTagNameNS(ns,'p')){
    // Skip deleted text from tracked changes; w:t contains ordinary and inserted text.
    if(isExcluded(p,null))continue;
    let line='';
    for(const el of p.getElementsByTagNameNS(ns,'*')){
      if(nearestParagraph(el)!==p||isExcluded(el,p))continue;
      if(el.localName==='t'){line+=el.textContent||'';}
      else if(el.localName==='tab')line+='\t';
      else if(el.localName==='br'||el.localName==='cr')line+='\n';
    }
    line=line.trim();
    if(line){total+=line.length+1;if(total>MAX_TEXT+1)error('Текст плана длиннее 50 000 символов. Сократите его или вставьте нужные фрагменты.');lines.push(line);}
  }
  return checkedText(lines.join('\n'));
}
async function read(file){
  if(!file||typeof file.arrayBuffer!=='function'||!file.size)error('Выберите непустой файл с планом урока.');
  if(file.size>MAX_FILE)error('Файл больше 10 МБ. Сократите его или вставьте текст вручную.');
  const name=String(file.name||'').toLowerCase();
  if(!/\.(docx|txt)$/.test(name))error('Поддерживаются Word (.docx) и текст (.txt). Для других форматов скопируйте текст вручную.');
  const buf=await file.arrayBuffer();
  if(buf.byteLength>MAX_FILE)error('Файл больше 10 МБ.');
  if(name.endsWith('.docx'))return xmlText(await wordXml(buf));
  return checkedText(decodeText(new Uint8Array(buf)));
}
const goalPatterns={
g1:/проблем|гипотез|поиск|обоснован|решени/iu,g2:/индивидуаль|групп|парн|в парах|самостоятель|фронталь/iu,g3:/прочност|закреплен|обобщен|повторен|применен|провер/iu,g4:/контрол|провер|критери|обратн|самооцен/iu,g5:/межпредмет|связь|перенос|нов[а-яё]* ситуац/iu,g6:/внимани|мотив|интерес|смен[а-яё]* деятельност/iu,g7:/дидактич|раздаточ|карточк|учебник|материал/iu,g8:/метод|при[её]м|форм[а-яё]* работ|задани/iu,g9:/нов[а-яё]* при[её]м|инновац|технолог|метод|вариант/iu,g10:/цифров|интерактив|презентац|техническ|компьютер|видео/iu,g11:/алгоритм|планирован|самоконтрол|врем[а-яё]*|план действий/iu,g12:/устн|диалог|монолог|обсужден|реч[а-яё]*|аргумент/iu,g13:/опрос|вопрос|доказ|ошиб|аргумент|обоснован/iu,g14:/диагност|затруднен|помощ|индивидуаль|ошиб/iu,g15:/фронталь|групп|пары|в парах|индивидуаль/iu,g16:/сравнен|обобщен|алгоритм|источник|самопровер/iu,g17:/инновац|апробац|нов[а-яё]* при[её]м|эффект/iu,g18:/практич|жизненн|применен|реальн[а-яё]* ситуац|контекст|функциональн|аргумент/iu,g19:/целеполага|цель урока|самостоятель|рефлекси|учебн[а-яё]* задач/iu,g20:/критери|самооцен|взаимооцен|обратн[а-яё]* связ|формирующ/iu,g21:/дифференц|разноуровн|индивидуальн|вариант[а-яё]* задани|опор[а-яё]*|поддержк/iu,g22:/источник|достоверн|критическ|сопостав|аргумент|доказ/iu,g23:/цифров|нейросет|\bИИ\b|сервис|ресурс|провер[а-яё]* информац/iu,g24:/групп|в парах|команд|сотруднич|рол[ьи]|взаимодейств|обсужден/iu,g25:/рефлекси|итог|самооцен|затруднен|следующ[а-яё]* шаг/iu,g26:/поддержк|доступн|инклюзи|адаптац|помощ|уважительн/iu};
function excerpts(text,goals=[],max=3,maxLen=220){
  const base=normal(text).slice(0,MAX_TEXT);if(!base)return [];
  const patterns=goals.map(g=>goalPatterns[g?.id]).filter(Boolean);
  const general=/этап|задани|упражнен|вопрос|целеполаг|мотив|рефлекси|самостоятель|групп|работ[а-яё]* в парах|оцениван|обратн[а-яё]* связ|провер|закреп|обсужден|планируем[а-яё]* результат/iu;
  const rows=base.split(/\n+|(?<=[.!?;])\s+(?=[А-ЯЁA-Z0-9])/u).map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean);
  const ranked=rows.map((s,i)=>({s,i,rank:patterns.reduce((n,re)=>n+(re.test(s)?10:0),0)+(general.test(s)?1:0)})).filter(({s,rank})=>rank&&s.length>6&&!/^(?:ф\.?\s*и\.?\s*о\.?|учитель|педагог|посетил[а]?|класс|учреждение|дата)\s*[:—-]/iu.test(s)&&!/[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d() -]{8,}\d/iu.test(s));
  ranked.sort((a,b)=>b.rank-a.rank||a.i-b.i);
  const chosen=[];const seen=new Set();
  for(const r of ranked){const key=r.s.toLowerCase();if(seen.has(key))continue;seen.add(key);let part=r.s;if(part.length>maxLen){const at=part.lastIndexOf(' ',maxLen-1);part=part.slice(0,at>maxLen/2?at:maxLen-1).trimEnd()+'…';}chosen.push({text:part,i:r.i});if(chosen.length>=max)break;}
  return chosen.sort((a,b)=>a.i-b.i).map(x=>x.text);
}
window.LessonPlan=Object.freeze({read,normal,excerpts,MAX_TEXT,MAX_FILE});
})();
