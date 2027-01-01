export const CRAWL_ORIGINS = ['http://*/*', 'https://*/*'];

export async function hasCrawlPermissions(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return false;
  try {
    return await chrome.permissions.contains({ origins: CRAWL_ORIGINS });
  } catch {
    return false;
  }
}

/**
 * Must be invoked synchronously from a user gesture (e.g. inside a click handler
 * before awaiting other async work) so Chrome shows/auto-grants the permission prompt.
 */
export async function requestCrawlPermissions(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) return false;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        resolve(value);
      };
      const checkGranted = () => {
        try {
          const result = chrome.permissions.contains({ origins: CRAWL_ORIGINS }, (granted) => {
            if (granted) finish(true);
          }) as unknown;
          if (result && typeof (result as Promise<boolean>).then === 'function') {
            (result as Promise<boolean>).then((granted) => { if (granted) finish(true); }, () => undefined);
          }
        } catch {
          // 忽略单次查询异常，等待下一次轮询
        }
      };
      // 同步用户手势内立即调用 request，避免前置 await 跨 IPC 任务导致手势失效。
      try {
        const result = chrome.permissions.request({ origins: CRAWL_ORIGINS }, (granted) => {
          const err = chrome.runtime?.lastError;
          if (!err) finish(Boolean(granted));
        }) as unknown;
        if (result && typeof (result as Promise<boolean>).then === 'function') {
          (result as Promise<boolean>).then((granted) => finish(Boolean(granted)), () => finish(false));
        }
      } catch {
        // 若 request 抛异常仍可通过轮询确认是否已授予
      }
      pollTimer = setInterval(checkGranted, 400);
      timeoutTimer = setTimeout(() => {
        chrome.permissions.contains({ origins: CRAWL_ORIGINS }, (granted) => finish(Boolean(granted)));
      }, 30_000);
    });
  } catch {
    return false;
  }
}
