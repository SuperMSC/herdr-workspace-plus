import { div } from "gpui-kit";
import { theme } from "herdr";
import { programIcon } from "./glass.js";

/** The icon of a CLI, like everywhere else a program shows. `bare` is its size on layouts without the glass look. */
export function providerIcon(provider, size = 18, bare = size) {
  const name = { claude: "claude", codex: "codex", agy: "antigravity" }[provider];
  if (!name) return div().w(size).h(size).text_center().child("●");
  // Use Herdr's own assets so its agent icons stay consistent after app updates.
  return programIcon(theme(), { icon: `icons/${name}.svg` }, size, bare);
}
