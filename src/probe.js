import WhatsAppVoice from './whatsapp.js';
import readline from 'node:readline/promises';
const client = new WhatsAppVoice();
await client.connect();
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
try {
  while (true) {
    const cmd = await rl.question('Scan QR in browser. Enter inspect, shot, or quit: ');
    if (cmd === 'quit') break;
    if (cmd === 'shot') await client.page.screenshot({ path: 'probe.png' });
    else console.log(JSON.stringify(await client.inspect(), null, 2));
  }
} finally {
  rl.close();
  await client.close();
}
