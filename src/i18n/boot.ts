import { initI18n } from "./index";
import { bindLanguagePickers } from "./picker";
import { bindReleaseLabels } from "../releaseLabel";
import { bindReleaseNotesButtons } from "../releaseNotesButton";

/**
 * Loaded by index.html before main.ts, as a script of its own: its few modules arrive long
 * before the game's (WebGPU, Rapier, the world), so the title screen is in the player's
 * language from the start instead of switching over once everything has loaded.
 */
initI18n();
bindLanguagePickers(document);
// The version and release date under スタート and in the credits (release.ts).
bindReleaseLabels(document);
// 更新内容 next to it: the release notes (release-notes/*.md), loaded when opened.
bindReleaseNotesButtons(document);
