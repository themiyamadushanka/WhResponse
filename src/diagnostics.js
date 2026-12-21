// Runs inside Chromium. Only return fixed categories, never dialog text.
export function callState() {
  const dialogs = [
    ...document.querySelectorAll(
      '[role=alertdialog],[role=dialog],[role=alert],dialog[open],[aria-modal=true]',
    ),
  ].filter((el) => el.checkVisibility() && el.getClientRects().length);
  const text = dialogs.map((el) => el.innerText).join(' ');
  const patterns = {
    microphone: /microphone|audio input/i,
    permission: /permission|allow access|access denied/i,
    browser: /unsupported|not supported|browser|chrome|firefox|safari/i,
    desktop: /desktop|download|windows app|mac app/i,
    network: /network|internet|connection failed|couldn.t connect/i,
    connecting: /connecting|reconnecting/i,
    popup: /pop.up|new window/i,
    failed: /failed|problem|error|went wrong|unable to/i,
    ended: /call ended|missed call|no answer|declined/i,
    retry: /try again|retry/i,
    confirm: /continue|join call|accept call/i,
  };
  const hints = Object.keys(patterns).filter((key) => patterns[key].test(text));
  return {
    dialogs: dialogs.length,
    hints,
    playing: [...document.querySelectorAll('audio,video')].some((m) => !m.paused && !!m.srcObject),
  };
}

// Explicit diagnostic only. Release the local input before monitoring starts.
export async function checkMicrophone() {
  if (location.origin !== 'https://web.whatsapp.com') return 'wrong origin';
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    return stream.getAudioTracks().some((t) => t.readyState === 'live') ? 'live' : 'no live track';
  } catch (e) {
    const known = [
      'NotAllowedError',
      'NotFoundError',
      'NotReadableError',
      'AbortError',
      'SecurityError',
    ];
    return known.includes(e.name) ? e.name : 'unavailable';
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
  }
}
