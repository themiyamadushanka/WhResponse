export { schedule } from './schedule.js';
export { clinicRequest } from './routes.js';
export const navigation =
  '<nav><a href="/hospital" target="_blank" rel="noopener">Appointments</a></nav>';
export async function welcome(speech, synthesizeGreeting) {
  const english = await synthesizeGreeting(speech, {
    voice: 'en-US-JennyNeural',
    text:
      process.env.HOSPITAL_GREETING_EN ||
      'Welcome to our hospital appointment service. To continue in English, please speak in English.',
  });
  const sinhala = await synthesizeGreeting(speech, {
    voice: 'si-LK-ThiliniNeural',
    text:
      process.env.HOSPITAL_GREETING_SI ||
      'සිංහල භාෂාවෙන් සේවාව ලබා ගැනීමට කරුණාකර සිංහලෙන් කතා කරන්න.',
  });
  return Buffer.concat([english, Buffer.alloc(6400), sinhala]);
}
