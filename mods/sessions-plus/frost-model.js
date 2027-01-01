// The root picture is the source of truth. These three files already ship with Files Plus.
const assets = "mods/files-plus/glass/deep-blue";
const original = { 0: assets + ".jpg", 8: assets + "-soft.webp", 16: assets + "-clear.webp" };

export function frostImage(percent) {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new Error("Enter a percentage from 0 to 100.");
  return original[percent] ?? `data/agent-workspace-glass/deep-blue-${percent}.webp`;
}

export function frostAmount(image) {
  for (const [value, path] of Object.entries(original)) if (image === path) return Number(value);
  const match = /^data\/agent-workspace-glass\/deep-blue-([1-9]\d?|100)\.webp$/.exec(image);
  return match ? Number(match[1]) : null;
}

// Only the pack's former three-choice control can be retired. Preserve edited and unrelated options.
export function migrateFrost(root, saved) {
  const opt = root.options?.frosted;
  if (!opt || opt.kind !== "choice" || root.background?.image !== original[0] || !root.colors?.glass_rim ||
      !Array.isArray(opt.choices) || opt.choices.length !== 3 ||
      opt.choices.some((choice, i) => choice?.value !== ["off", "soft", "clear"][i]) ||
      !["off", "soft", "clear"].includes(opt.default)) return false;
  const values = { off: 0, soft: 8, clear: 16 };
  if (Object.keys(opt.set ?? {}).length !== 2) return false;
  for (const key of ["soft", "clear"]) {
    const patch = opt.set[key], node = patch?.[root.id], bg = node?.background;
    if (bg?.image !== original[values[key]] || Object.keys(patch).length !== 1 || Object.keys(node).length !== 1 ||
        Object.keys(bg).some(name => !["fit", "image"].includes(name)) || bg.fit !== root.background.fit) return false;
  }
  root.background.image = original[values[Object.hasOwn(values, saved) ? saved : opt.default]];
  delete root.options.frosted;
  return true;
}

export function adjustableFrost(root) {
  return root?.window_blur === true && root.colors?.glass_rim && /^#[\da-f]{6}00$/i.test(root.colors.glass_side) &&
    !root.options?.frosted ? frostAmount(root.background?.image) : null;
}

export function parsePercent(text) {
  const value = String(text).trim().replace(/\s*[%％]$/, "");
  return /^\d{1,3}$/.test(value) && Number(value) <= 100 ? Number(value) : null;
}
