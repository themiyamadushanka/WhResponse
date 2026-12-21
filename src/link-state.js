export function readLinkState(page) {
  return page.evaluate(() => {
    // Missing QR alone can also mean WhatsApp is still loading.
    const chats = document.querySelector(
      '#pane-side, [data-testid="chat-list"], #side [aria-label="Chats"]',
    );
    if (chats?.checkVisibility()) return { linked: true };
    const canvases = [...document.querySelectorAll('canvas')].filter((c) => {
      const r = c.getBoundingClientRect();
      return (
        r.width >= 120 &&
        r.height >= 120 &&
        Math.abs(r.width - r.height) < 10 &&
        c.checkVisibility()
      );
    });
    const canvas =
      canvases.find((c) => c.closest('[data-ref]')) ||
      canvases.find((c) => c.getAttribute('aria-label')?.toLowerCase().includes('qr')) ||
      canvases[0];
    return { linked: false, data: canvas?.toDataURL('image/png') };
  });
}
