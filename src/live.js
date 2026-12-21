import { WebSocketServer, WebSocket } from 'ws';

// Same port, Basic credentials and origin as the private dashboard.
// Subscribers are read-only and receive no backlog.
export function liveFeed(server, auth) {
  const feed = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin;
    if (
      req.url !== '/live' ||
      !auth(req) ||
      !['https://' + req.headers.host, 'http://' + req.headers.host].includes(origin)
    ) {
      socket.destroy();
      return;
    }
    feed.handleUpgrade(req, socket, head, (client) => {
      client.on('error', () => client.terminate());
      client.on('message', () => client.close(1008));
    });
  });
  return (type, text = '') => {
    for (const client of feed.clients) {
      if (client.bufferedAmount > 65536) client.terminate();
      else if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ type, text }));
    }
  };
}

export const livePanel = `
<details class="live" open>
<summary>Live conversation</summary><small id="link">Connecting…</small>
<div class="messages"><div><p>Caller</p><strong id="caller" dir="auto"></strong>
</div><div><p>AI assistant</p><strong id="reply" dir="auto"></strong>
</div></div></details>
<script>
function connectFeed(){
  const link=document.getElementById('link'),caller=document.getElementById('caller'),reply=document.getElementById('reply');
  const socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/live');
  socket.onopen=()=>{link.textContent='Live · waiting for speech'};
  socket.onclose=()=>{link.textContent='Reconnecting…';caller.textContent=reply.textContent='';setTimeout(connectFeed,3000)};
  socket.onmessage=event=>{
    const {type,text}=JSON.parse(event.data);
    if(type==='end'){caller.textContent=reply.textContent='';link.textContent='Call ended';}
    if(type==='partial'||type==='user'){caller.textContent=text;link.textContent=type==='partial'?'Listening…':'Caller speaking';}
    if(type==='start')reply.textContent='…';
    if(type==='delta')reply.textContent=(reply.textContent==='…'?'':reply.textContent)+text;
    if(type==='reply')reply.textContent=text;
    if(type==='error')reply.textContent='The assistant couldn’t reply. Please try again.';
  };
}
connectFeed();
</script>`;
