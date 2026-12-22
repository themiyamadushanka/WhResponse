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
        'Thank you for calling our medical appointment service. For assistance in English, please say English.',
    }),
    synthesizeGreeting(speech, {
      voice: 'si-LK-ThiliniNeural',
      text:
        process.env.HOSPITAL_GREETING_SI ||
        'සිංහල භාෂාවෙන් සේවාව ලබා ගැනීමට, කරුණාකර සිංහල කියන්න.',
    }),
  ]);
  const combine = (part) => Buffer.concat([typeof first === 'function' ? first() : first, Buffer.alloc(6400), part]);
  return typeof sinhala === 'function' || typeof first === 'function' ? () => combine(typeof sinhala === 'function' ? sinhala() : sinhala) : combine(sinhala);
}
