import { WhResponse } from 'whresponse';

// Supply a private UI callback. Never put a login QR on a public route.
export async function link(updatePrivateView) {
  const bot = new WhResponse({ qr: 'custom' });
  bot.on('qr', png => updatePrivateView({ png, linked: false }));
  bot.on('qrCleared', () => updatePrivateView({ linked: false }));
  bot.on('connected', () => updatePrivateView({ linked: true }));
  bot.on('disconnected', () => updatePrivateView({ linked: false }));
  bot.on('error', error => updatePrivateView({ linked: false, error: error.message }));
  await bot.start();
  return bot;
}
