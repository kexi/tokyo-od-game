import { confirmDataUse } from "./dataNotice";
import { captureFailure } from "./diagnostics";
import { bindText, t } from "./i18n";

/**
 * The page's game script (index.html, after diagnosticsBoot.ts and i18n/boot.ts): asks about the
 * data first (dataNotice.ts), and only on a yes fetches the game itself. Why a dynamic import and
 * not main.ts as the script: a static one is downloaded with the page (main's chunk is a few MB),
 * before anyone was asked.
 */
await confirmDataUse();
try {
  await import("./main");
} catch (error) {
  // The game's code did not arrive (offline, a deploy replaced its chunk): said where the progress is.
  captureFailure("fatal", error);
  const status = document.querySelector("#loading-status");
  if (status) bindText(status, () => t("loading.failed", { error: String(error) }));
}
