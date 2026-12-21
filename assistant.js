import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';

export function openAIConfig(env) {
  const endpoint = env.AZURE_OPENAI_ENDPOINT?.trim().replace(/\/+$/,'');
  const key = env.AZURE_OPENAI_API_KEY?.trim();
  const model = env.AZURE_OPENAI_DEPLOYMENT?.trim() || 'gpt-5-mini';
  if (!key) throw Error('Set AZURE_OPENAI_API_KEY');
  if (!/^https:\/\/[a-z0-9-]+\.(openai\.azure\.com|services\.ai\.azure\.com)(\/openai\/v1)?$/i.test(endpoint)) {
    throw Error('Use the Azure OpenAI HTTPS resource endpoint, e.g. https://RESOURCE.openai.azure.com');
  }
  return {url:endpoint.replace(/\/openai\/v1$/i,'')+'/openai/v1/chat/completions',key,model};
}

export async function streamReply(config,messages,signal,onDelta,request=fetch) {
  const response=await request(config.url,{
    method:'POST',redirect:'error',
    headers:{'api-key':config.key,'Content-Type':'application/json'},
    body:JSON.stringify({model:config.model,messages,stream:true,
      reasoning_effort:'minimal',max_completion_tokens:1024}),
    signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('Azure OpenAI HTTP '+response.status);
  }
  const source=Readable.fromWeb(response.body);
  const lines=createInterface({input:source,crlfDelay:Infinity});
  let reply='',finished=false;
  try {
    for await (const line of lines) {
      signal.throwIfAborted();
      if (!line.startsWith('data:')) continue;
      const data=line.slice(5).trim();
      if (data==='[DONE]') break;
      let event;
      try { event=JSON.parse(data); } catch { throw Error('Invalid Azure OpenAI stream'); }
      if (event.error) throw Error('Azure OpenAI stream error');
      const choice=event.choices?.[0];
      if (choice?.finish_reason==='stop') finished=true;
      const chunk=choice?.delta?.content;
      if (typeof chunk==='string' && chunk) {
        reply+=chunk;
        onDelta(chunk);
      }
    }
  } finally {
    lines.close();
    source.destroy();
  }
  if (!finished || !reply.trim()) throw Error('No complete Azure OpenAI reply');
  return reply.trim();
}

// One conversation per call. Merge fragments arriving during a reply into
// one follow-up so the microphone never plays two replies at the same time.
export function conversation({config,language,signal,speak,emit,log,ask=streamReply}) {
  const instruction={role:'developer',content:
    'You are a helpful AI phone assistant. Answer in '+language+
    ' using one or two short, natural spoken sentences. No markdown. If unclear, ask for clarification. Do not invent business facts or claim to take actions.'};
  let backlog='',busy=false;
  const history=[];
  return async function submit(text) {
    if (signal.aborted) return;
    backlog=(backlog+' '+text).trim().slice(-4000);
    if (busy) return;
    busy=true;
    try {
      while (backlog && !signal.aborted) {
        const user={role:'user',content:backlog};
        backlog='';
        try {
          emit('start','');
          const answer=await ask(config,[instruction,...history,user],signal,delta=>{
            if (!signal.aborted) emit('delta',delta);
          });
          signal.throwIfAborted();
          log('[AI]',answer);
          emit('reply',answer);
          await speak(answer);
          history.push(user,{role:'assistant',content:answer});
          if (history.length>12) history.splice(0,2);
        } catch (error) {
          if (!signal.aborted) {
            log('[AI] Reply failed',error.message);
            emit('error','Reply failed. Check VPS logs.');
          }
        }
      }
    } finally { busy=false; }
  };
}
