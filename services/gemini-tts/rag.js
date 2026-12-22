import { readFileSync } from 'node:fs';
const entries = readFileSync(new URL('./knowledge.txt', import.meta.url), 'utf8').trim().split(/\n\s*\n/).filter(Boolean);
const model = 'models/gemini-embedding-001';
export const knowledgeTool = {type:'function',name:'search_knowledge',description:'Search Omixelo company Q&A only when the caller asks about Omixelo or follows up on its services. Not for general questions.',parameters:{type:'object',required:['query'],properties:{query:{type:'string'}}}};
export function createRetriever(key) {
 let index;
 async function embed(texts, taskType) {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/'+model+':batchEmbedContents',{method:'POST',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},signal:AbortSignal.timeout(4500),body:JSON.stringify({requests:texts.map(text=>({model,content:{parts:[{text}]},taskType,outputDimensionality:768}))})});
  if(!res.ok) {await res.body?.cancel();throw Error('Embedding HTTP '+res.status);}
  const {embeddings}=await res.json();
  if(!Array.isArray(embeddings)||embeddings.length!==texts.length)throw Error('Invalid embeddings');
  return embeddings.map(e=>{const v=e.values;if(!Array.isArray(v)||v.length!==768||!v.every(Number.isFinite))throw Error('Invalid vector');const n=Math.hypot(...v);if(!n)throw Error('Empty vector');return v.map(x=>x/n);});
 }
 return async query=>{
  if(typeof query!=='string'||!query.trim()||query.length>500||!entries.length)return {matches:[]};
  index ??= embed(entries,'RETRIEVAL_DOCUMENT').catch(e=>{index=undefined;throw e;});
  const [vectors,[q]]=await Promise.all([index,embed([query],'RETRIEVAL_QUERY')]);
  return {matches:vectors.map((v,i)=>({score:v.reduce((s,x,j)=>s+x*q[j],0),text:entries[i]})).filter(x=>x.score>=0.45).sort((a,b)=>b.score-a.score).slice(0,3).map(x=>x.text)};
 };
}
