import { spawn } from 'node:child_process';
export async function transcribe({
  key,
  region,
  language = 'si-LK',
  source = 'wa_out.monitor',
  signal,
  onText,
  onPartial,
  phrases = [],
  bilingual = false,
}) {
  if (!key || !region) throw Error('Azure credentials required');
  if (signal.aborted) return;
  const sdk = await import('microsoft-cognitiveservices-speech-sdk');
  const config = sdk.SpeechConfig.fromSubscription(key, region);
  if (!bilingual) config.speechRecognitionLanguage = language;
  const stream = sdk.AudioInputStream.createPushStream(
    sdk.AudioStreamFormat.getWaveFormatPCM(16000, 16, 1),
  );
  const input = sdk.AudioConfig.fromStreamInput(stream);
  let recognizer;
  if (bilingual) {
    const detect = sdk.AutoDetectSourceLanguageConfig.fromLanguages(['si-LK', 'en-US']);
    detect.mode = sdk.LanguageIdMode.Continuous;
    recognizer = sdk.SpeechRecognizer.FromConfig(config, detect, input);
  } else recognizer = new sdk.SpeechRecognizer(config, input);
  if (phrases.length) {
    const hints = sdk.PhraseListGrammar.fromRecognizer(recognizer);
    for (const phrase of phrases) hints.addPhrase(phrase);
  }
  const p = spawn('parec', [
    '--raw',
    '--rate=16000',
    '--channels=1',
    '--format=s16le',
    '--device=' + source,
  ]);
  let stop;
  try {
    await new Promise((resolve, reject) => {
      stop = () => resolve();
      signal.addEventListener('abort', stop, { once: true });
      p.on('error', reject);
      p.on('exit', (code) => {
        if (!signal.aborted) reject(Error('Audio capture exited: ' + code));
      });
      p.stdout.on('data', (b) =>
        stream.write(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)),
      );
      if (onPartial)
        recognizer.recognizing = (_, e) => {
          if (!signal.aborted && e.result.text) onPartial(e.result.text);
        };
      recognizer.recognized = (_, e) => {
        if (!signal.aborted && e.result.reason === sdk.ResultReason.NoMatch)
          console.log('[STT] No recognizable speech');
        if (e.result.reason === sdk.ResultReason.RecognizedSpeech && e.result.text)
          onText(
            e.result.text,
            bilingual ? sdk.AutoDetectSourceLanguageResult.fromResult(e.result).language : language,
          );
      };
      recognizer.canceled = (_, e) => {
        if (e.reason === sdk.CancellationReason.Error) reject(Error(e.errorDetails));
        else resolve();
      };
      recognizer.sessionStopped = resolve;
      if (signal.aborted) resolve();
      else recognizer.startContinuousRecognitionAsync(() => {}, reject);
    });
  } finally {
    signal.removeEventListener('abort', stop);
    p.stdout.removeAllListeners('data');
    p.kill();
    stream.close();
    recognizer.close();
  }
}
