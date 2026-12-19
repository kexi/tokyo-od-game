import { bindText, t } from "./i18n";
import { RELEASE, type Release } from "./release";

/** The version line in the player's language (no date when git had none, e.g. a tarball build). */
export function releaseText(release: Release = RELEASE): string {
  const { version, commit, date } = release;
  return date ? t("title.release", { version, commit, date }) : t("title.releaseNoDate", { version, commit });
}

/** Fills every `[data-release]` (title screen, credits) and keeps it in step with a language switch. */
export function bindReleaseLabels(root: ParentNode = document): void {
  for (const el of root.querySelectorAll("[data-release]")) bindText(el, () => releaseText());
}
