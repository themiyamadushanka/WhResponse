export const knowledgeTool = {type:'function',name:'search_knowledge',description:'Search Omixelo company Q&A only when the caller asks about Omixelo or follows up on its services. Not for general questions.',parameters:{type:'object',required:['query'],properties:{query:{type:'string'}}}};
export function createRetriever() {
 return async query => {
  if(typeof query!=='string'||!query.trim()||query.length>500)return {matches:[]};
  if(!process.env.RAG_TOKEN)throw Error('RAG token missing');
  const response=await fetch('https://whresponse-rag.themiyamadushanka371.workers.dev',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+process.env.RAG_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({query}),signal:AbortSignal.timeout(5000)});
  if(!response.ok){await response.body?.cancel();throw Error('RAG HTTP '+response.status);}
  const result=await response.json();
  if(!Array.isArray(result.matches))throw Error('Invalid RAG response');
  return result;
 };
}
