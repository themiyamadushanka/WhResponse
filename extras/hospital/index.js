export { schedule } from './schedule.js';
export { clinicRequest } from './routes.js';
export const navigation =
  '<nav><b>QR &amp; calls</b> · <a href="/hospital" target="_blank" rel="noopener">Doctor channeling ↗</a></nav>';
export async function welcome(speech, synthesizeGreeting) {
  const english = await synthesizeGreeting(speech, {
    voice: 'en-US-JennyNeural',
    text: 'Welcome to our hospital appointment service. To continue in English, please speak in English.',
  });
  const sinhala = await synthesizeGreeting(speech, {
    voice: 'si-LK-ThiliniNeural',
    text: 'සිංහල භාෂාවෙන් සේවාව ලබා ගැනීමට කරුණාකර සිංහලෙන් කතා කරන්න.',
  });
  return Buffer.concat([english, Buffer.alloc(6400), sinhala]);
}
