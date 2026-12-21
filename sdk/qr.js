import { readLinkState } from '../src/link-state.js';
import { setTimeout as wait } from 'node:timers/promises';

// Keep decoding dependencies out of web and custom integrations.
export async function terminalQR(image, output = process.stdout) {
  const [{ PNG }, { default: decode }, { default: terminal }] = await Promise.all([
    import('pngjs'), import('jsqr'), import('qrcode-terminal'),
  ]);
  const { data, width, height } = PNG.sync.read(image);
  const qr = decode(new Uint8ClampedArray(data), width, height);
  if (!qr) throw Error('Cannot decode the login QR. Try web mode.');
  terminal.generate(qr.data, { small: true }, art => {
    if (output.columns && art.split('\n')[0].length + 6 > output.columns)
      throw Error('Widen the terminal or use web mode to scan the QR.');
    output.write('\nWhatsApp → Linked devices → Link a device\n\x1b[97;40m' +
      art.split('\n').map(line => '███' + line + '███').join('\n') + '\x1b[0m\n');
  });
}

export async function watchLink(page, signal, update, interval = 1500) {
  let previous;
  while (!signal.aborted && !page.isClosed()) {
    let result;
    try {
      result = await readLinkState(page);
    } catch (error) {
      if (signal.aborted || page.isClosed()) return;
      if (!/Execution context was destroyed/.test(error.message)) throw error;
    }
    if (signal.aborted) return;
    const key = result?.linked ? 'linked' : result?.data || 'loading';
    if (key !== previous) {
      const image = result?.data ? Buffer.from(result.data.split(',')[1], 'base64') : null;
      await update(key === 'linked', image);
      previous = key;
    }
    await wait(result?.linked ? interval * 4 : interval, undefined, { signal })
      .catch(error => { if (!signal.aborted) throw error; });
  }
}
