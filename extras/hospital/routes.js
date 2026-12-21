import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('./dashboard.html', import.meta.url));

export async function clinicRequest(req, res, store) {
  res.setHeader('X-Frame-Options', 'DENY');
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/hospital') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html);
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'GET') {
    const date = url.searchParams.get('date') || store.dates()[0];
    const day = store.day(date);
    if (!day) res.statusCode = 400;
    return res.end(JSON.stringify(day));
  }
  if (
    req.method !== 'POST' ||
    req.headers['x-whresponse'] !== 'reserve' ||
    req.headers['content-type'] !== 'application/json'
  ) {
    res.writeHead(403);
    res.end();
    return;
  }
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2000) {
      res.writeHead(413);
      res.end();
      return;
    }
  }
  let input;
  try {
    input = JSON.parse(body);
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }
  const result = input && store.reserve(input, 'Desk');
  res.statusCode = result ? 201 : 409;
  res.end(JSON.stringify(result));
}
