const stop = new Set("a an the is are was were be been being do does did can could would should will shall may might of in on to for from by with and or not no as at this that it its we you your our they their what where when who whom why how which about tell me please much many any all".split(" "));
export const MAX_TEXT = 1000000;
export const samples = [
 {name:"Support policy.md",text:"The refund window is 14 calendar days from purchase if course access has not been used. Refund requests must be submitted by email with the order number. Support hours are Monday through Friday, between 9 AM and 6 PM India Standard Time. The team normally replies within two business days."},
 {name:"Course guide.md",text:"The introductory AI course includes six live sessions. Students receive a completion certificate after attending at least five sessions. Course materials remain accessible for 90 days after the final session. The course includes practical exercises in Python and responsible AI."}
];
export function terms(value){return [...new Set((value.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).filter(t=>!stop.has(t)).map(t=>t.length>4?t.replace(/(?:ies|s)$/u,"") : t))];}
export function passages(doc){return doc.text.split(/\n+|(?<=[.!?])\s+/u).map(t=>t.trim()).filter(Boolean).flatMap(t=>t.length>650?t.match(/.{1,650}(?:\s|$)|.{1,650}/gs)||[]:[t]).map((text,i)=>({id:doc.id,name:doc.name,number:i+1,text:text.trim()}));}
export function retrieve(question, docs){
 const query=terms(question);const candidates=docs.flatMap(passages);
 if(!query.length)return {question,query,scanned:candidates.length,hits:[],reason:"Ask a more specific question with topic keywords."};
 const ranked=candidates.map(p=>{const words=new Set(terms(p.text));const matched=query.filter(t=>words.has(t));return {...p,matched,score:matched.length/query.length};})
 .filter(p=>p.matched.length>=Math.min(2,query.length)&&p.score>=.5).sort((a,b)=>b.score-a.score||b.matched.length-a.matched.length||a.number-b.number);
 const hits=ranked.slice(0,4);
 return {question,query,scanned:candidates.length,hits,reason:hits.length?"Relevant passages found. Relevance is lexical overlap, not proof of an answer.":"No passage met the lexical-match threshold. Add a relevant document or rephrase the question."};
}
