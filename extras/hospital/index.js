export { schedule } from './schedule.js';
export { clinicRequest } from './routes.js';
export const navigation =
  '<nav><a href="/hospital" target="_blank" rel="noopener">Appointments</a></nav>';
export async function welcome(speech, synthesizeGreeting) {
  const [first, sinhala] = await Promise.all([
    synthesizeGreeting(speech, {
      voice: 'en-US-JennyNeural',
      text:
        process.env.HOSPITAL_GREETING_EN ||
        'Welcome to our hospital appointment service. To continue in English, please speak in English.',
    }),
    synthesizeGreeting(speech, {
      voice: 'si-LK-ThiliniNeural',
      text:
        process.env.HOSPITAL_GREETING_SI ||
        'සිංහල භාෂාවෙන් සේවාව ලබා ගැනීමට කරුණාකර සිංහලෙන් කතා කරන්න.',
    }),
  ]);
  const combine = (part) => Buffer.concat([first, Buffer.alloc(6400), part]);
  return typeof sinhala === 'function' ? () => combine(sinhala()) : combine(sinhala);
}
