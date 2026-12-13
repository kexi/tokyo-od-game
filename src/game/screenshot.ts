/**
 * The screenshot (撮影, the toolbar's button and 0 / F12): the drawn frame saved as a PNG download.
 * Only the 3D view is saved, not the HUD: the lat/lon line (off by default, 設定 › 画面) never ends
 * up in a picture someone posts.
 */

const pad = (n: number): string => String(n).padStart(2, "0");

/** The download's name, by the local clock: tokyo-open-drive-20261213-114512.png. */
export function screenshotFileName(at: Date): string {
  const day = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  return `tokyo-open-drive-${day}-${time}.png`;
}

/**
 * Save the canvas as a PNG. Call it in the task that drew the frame (the canvas still holds it);
 * toBlob copies the pixels at once and encodes off the main thread. Resolves with the file's name,
 * or null when the browser gave no picture.
 */
export function saveScreenshot(canvas: HTMLCanvasElement, at = new Date()): Promise<string | null> {
  const name = screenshotFileName(at);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(null);
        return;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      resolve(name);
    }, "image/png");
  });
}

/** The shutter: a short white flash over the screen, so the press is seen. */
export function flashShutter(): void {
  const el = document.createElement("div");
  el.className = "shutter-flash";
  document.body.append(el);
  setTimeout(() => el.remove(), 300);
}
