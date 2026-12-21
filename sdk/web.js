import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { liveFeed, livePanel } from '../src/live.js';

export async function openDashboard({ password, port = 10000 }, state) {
  if (!password?.trim()) throw Error('Web mode requires dashboard.password');
  const expected = Buffer.from('Basic ' + Buffer.from('admin:' + password).toString('base64'));
  const auth = req => {
    const value = Buffer.from(req.headers.authorization || '');
    return value.length === expected.length && timingSafeEqual(value, expected);
  };
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
  const html = readFileSync(new URL('../src/dashboard.html', import.meta.url), 'utf8')
    .replace('<!--mode-->', 'WhatsApp calls').replace('<!--version-->', version)
    .replace('<!--hospital-->', '').replace('<!--live-->', () => livePanel);
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!auth(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="WhResponse"' });
      return res.end();
    }
    switch (req.url.split('?')[0]) {
      case '/':
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end(html);
      case '/status':
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ status: state.status }));
      case '/qr.png':
        if (state.linked) res.writeHead(204);
        else if (!state.image) res.writeHead(404);
        else res.setHeader('Content-Type', 'image/png');
        return res.end(state.linked ? undefined : state.image);
      default:
        res.writeHead(404);
        res.end();
    }
  });
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  const send = liveFeed(server, auth);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    send,
    close() {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
