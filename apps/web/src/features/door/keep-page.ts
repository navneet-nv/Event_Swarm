/**
 * Keeps this page on the phone, so that it opens without internet as well. Resolves when everything is
 * there. Not every browser can do this; then the page needs internet to be opened, and works from then on.
 */
export async function keepPage(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register('/door-sw.js', { scope: '/door' });
    const { active } = await navigator.serviceWorker.ready;
    if (!active) return false;
    const files = performance
      .getEntriesByType('resource')
      .map(({ name }) => name)
      .filter((name) => name.startsWith(`${window.location.origin}/assets/`));
    const kept = new Promise<boolean>((resolve) => {
      navigator.serviceWorker.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
        if (JSON.stringify(data) === '{"type":"kept"}') resolve(true);
      });
      setTimeout(() => resolve(false), 30_000);
    });
    active.postMessage({ type: 'keep', urls: ['/door', ...new Set(files)] });
    return await kept;
  } catch {
    return false;
  }
}
