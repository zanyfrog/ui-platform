
/** Restrict the experimental Canvas to explicitly provisioned local demos. */
export function canvasDevelopmentEnabled(dev: boolean, appKey: string, location: Pick<Location, 'hostname' | 'port' | 'search'> | null): boolean {
  if (!dev || !location || !['localhost', '127.0.0.1'].includes(location.hostname) ||
      new URLSearchParams(location.search).get('canvasV2') !== '1') return false;
  return appKey === 'synthetic-north' && ['56449', '56479', '56489', '56499', '56509'].includes(location.port) ||
    appKey === 'demo' && location.port === '5274';
}

/** Time-bounded display admission using the existing authorized Page read. */
export function createCanvasAdmission(check: (signal: AbortSignal) => Promise<boolean>, update: () => void) {
  let controller: AbortController | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let repeat: ReturnType<typeof setTimeout> | undefined;
  let validUntil = 0;
  function withdraw() {
    validUntil = 0;
    clearTimeout(expiry);
    update();
  }
  function stop() {
    const wasActive = !!controller;
    controller?.abort();
    controller = undefined;
    clearTimeout(repeat);
    if (wasActive) withdraw();
  }
  async function renew(owner: AbortController) {
    if (owner !== controller) return;
    const deadline = performance.now()+1800;
    const attempt = new AbortController();
    const signal = AbortSignal.any([owner.signal,attempt.signal]);
    const limit = setTimeout(() => attempt.abort(),1500);
    try {
      const allowed = await check(signal);
      if (owner !== controller) return;
      if (!allowed && !signal.aborted) { stop(); return; }
      if (signal.aborted || performance.now() >= deadline) withdraw();
      else {
        validUntil = deadline;
        clearTimeout(expiry);
        expiry = setTimeout(withdraw,deadline-performance.now());
        update();
      }
    } catch (error) {
      if (owner !== controller) return;
      const status = (error as {status?: number})?.status;
      if (status === 401 || status === 403) { stop(); return; }
      // A failed or busy read provides no evidence. Retry once the same active editor can read again.
      withdraw();
    } finally { clearTimeout(limit); }
    if (owner === controller) repeat = setTimeout(() => { void renew(owner); },650);
  }
  return {
    valid:()=>!!controller && performance.now() < validUntil,
    start() {
      if (controller) return;
      controller = new AbortController();
      void renew(controller);
    },
    stop,
  };
}


/** Bind projection to the identity already captured by the authorized Page editor. */
export function canvasPageMatches(original: string | undefined, current: string | undefined, pageId: string | undefined, contextPageId: string | undefined): boolean {
  return !!original && original === current && !!pageId && pageId === contextPageId;
}
