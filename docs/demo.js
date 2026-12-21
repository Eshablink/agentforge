import {MAX_TEXT,samples,passages,retrieve} from "./engine.mjs";
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
let docs=[], history=[], last=null, serial=0;
const makeDoc=(name,text)=>({id:++serial,name,text});
function renderDocs(){
 $("docs").replaceChildren();$("count").textContent=docs.length;
 $("composer-info").textContent=docs.length?docs.length+" local document"+(docs.length===1?"":"s")+" · ready":"Add a document to begin";
 for(const doc of docs){const row=el("div",undefined,"doc"),info=el("div",undefined,"doc-info"); info.append(el("b",doc.name),el("small",passages(doc).length+" passages"));const remove=el("button","×","remove");remove.type="button";remove.setAttribute("aria-label","Remove "+doc.name);remove.onclick=()=>{docs=docs.filter(d=>d.id!==doc.id);invalidate();renderDocs();}; row.append(el("span","▤","doc-icon"),info,remove);$("docs").append(row);}
 if(!docs.length)$("docs").append(el("p","No documents yet.","muted"));
}
function invalidate(){last=null;$("export").disabled=true;$("found").textContent="0";$("evidence").replaceChildren(el("div","Run a query to inspect sources.","placeholder"));$("result").replaceChildren(el("div","Knowledge changed. Ask a question to refresh the evidence.","empty"));renderDetails();}
function renderDetails(result){$("details").replaceChildren();for(const [k,v] of [["Method","Lexical search"],["Passages scanned",result?String(result.scanned):"—"],["Matched keywords",result?result.query.join(", ")||"None":"—"],["Generation","None — extractive"],["Data handling","In-memory, local"]]){$("details").append(el("dt",k),el("dd",v));}}
function setSamples(){docs=samples.map(d=>makeDoc(d.name,d.text));invalidate();renderDocs();$("file-status").textContent="Fictional sample policies loaded.";}
function add(name,text){if(!text.trim())throw Error("Document is empty.");if(text.length>MAX_TEXT)throw Error("Document exceeds 1 MB of text.");if(docs.length>=20)throw Error("Limit: 20 documents.");docs.push(makeDoc(name,text));invalidate();renderDocs();}
function renderHistory(){$("history").replaceChildren();if(!history.length)$("history").append(el("p","Your questions appear here.","muted"));for(const q of history){const b=el("button",q);b.onclick=()=>{$("question").value=q;run(q,false);};$("history").append(b);}}
function run(question,save=true){
 const q=question.trim();if(!q)return;
 last=retrieve(q,docs);const result=last;
 if(save){history=[q,...history.filter(x=>x!==q)].slice(0,12);renderHistory();}
 $("result").replaceChildren();$("evidence").replaceChildren();$("found").textContent=result.hits.length;
 $("result").append(el("span",result.hits.length?"RELEVANT EVIDENCE":"INSUFFICIENT EVIDENCE","tag"),el("h2",q),el("p",result.reason));
 for(const [i,hit] of result.hits.entries()){
  const quote=el("div",undefined,"quote");quote.append(el("p",hit.text),el("p","["+ (i+1)+"] "+hit.name+" · passage "+hit.number,"qid"));$("result").append(quote);
  const card=el("article",undefined,"source");card.append(el("b","["+ (i+1)+"] "+hit.name),el("p",hit.text),el("small","Passage "+hit.number+" · "+hit.matched.length+"/"+result.query.length+" query terms matched"));const details=el("details");details.append(el("summary","Matched terms"),el("p",hit.matched.join(", ")));card.append(details);$("evidence").append(card);
 }
 if(!result.hits.length)$("evidence").append(el("div","No matching passages. No unsupported answer generated.","placeholder"));
 $("export").disabled=false;renderDetails(result);
}
$("ask").addEventListener("submit",e=>{e.preventDefault();run($("question").value);});
$("question").addEventListener("keydown",e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();run($("question").value);}});
document.querySelectorAll("[data-query]").forEach(b=>b.addEventListener("click",()=>{$("question").value=b.dataset.query;run(b.dataset.query);}));
$("sample").onclick=setSamples;
$("paste-toggle").onclick=()=>{$("paste").hidden=!$("paste").hidden;if(!$("paste").hidden)$("docname").focus();};
$("paste").onsubmit=e=>{e.preventDefault();try{add($("docname").value.trim()||"Pasted text",$("doctext").value);$("paste").reset();$("paste").hidden=true;$("file-status").textContent="Document added locally.";}catch(err){$("file-status").textContent=err.message;}};
$("files").onchange=async e=>{const errors=[];let count=0;for(const file of Array.from(e.target.files)){try{if(!/\.(txt|md)$/i.test(file.name))throw Error("TXT or Markdown only.");if(file.size>MAX_TEXT)throw Error("File exceeds 1 MB.");add(file.name,await file.text());count++;}catch(err){errors.push(file.name+": "+err.message);}}$("file-status").textContent=[count?count+" document(s) added.":"",...errors].filter(Boolean).join(" ");e.target.value="";};
$("clear-history").onclick=()=>{history=[];renderHistory();};
$("theme").onclick=()=>{const root=document.documentElement;root.dataset.theme=root.dataset.theme==="light"?"dark":"light";};
$("export").onclick=()=>{if(!last)return;const blob=new Blob([JSON.stringify({...last,method:"local lexical extractive retrieval",notLLM:true},null,2)],{type:"application/json"});const url=URL.createObjectURL(blob),a=el("a");a.href=url;a.download="agentforge-evidence.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
setSamples();$("result").replaceChildren(el("div","Choose a sample question or ask about your own text.","empty"));
if("serviceWorker" in navigator && location.protocol!=="file:")navigator.serviceWorker.register("./sw.js").catch(()=>{});
