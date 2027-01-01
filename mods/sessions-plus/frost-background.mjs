// Run once on a committed percentage. The built-in WebP already contains all
// the colour detail. Replace just its transparency plane, without a codec.
import { linkSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { frostImage } from "./frost-model.js";

function falloff(distance, start, end) {
  const t = Math.min(1, Math.max(0, (distance - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export function frostWebp(base, percent) {
  frostImage(percent);
  // The pack's 2560×1440 extended WebP has VP8X, ALPH and VP8 chunks, in that order.
  const width = 2560, height = 1440, length = width * height + 1;
  const colour = 38 + base.readUInt32LE(34) + (base[34] & 1);
  if (base.toString("ascii", 8, 16) !== "WEBPVP8X" || base.toString("ascii", 30, 34) !== "ALPH" ||
      base.readUIntLE(24, 3) !== width - 1 || base.readUIntLE(27, 3) !== height - 1 ||
      base.toString("ascii", colour, colour + 4) !== "VP8 ") throw new Error("Unsupported glass texture.");
  // The ALPH header is zero (raw alpha), followed by the pixels and one byte of RIFF alignment.
  const out = Buffer.alloc(38 + length + 1 + base.length - colour);
  base.copy(out, 0, 0, 34);
  out.writeUInt32LE(out.length - 8, 4);
  out.writeUInt32LE(length, 34);
  base.copy(out, 38 + length + 1, colour);

  // Let about 40% as much light through the middle as at the sides.
  const columns = Float64Array.from({ length: width }, (_, x) =>
    falloff(Math.min(x, width - 1 - x) / width, .06, .2));
  for (let y = 0; y < height; y++) {
    const middle = .06 + .54 * falloff(Math.min(y, height - 1 - y) / height, 0, .19);
    for (let x = 0; x < width; x++) {
      out[39 + y * width + x] = Math.round(255 * (1 - percent / 100 * (1 - columns[x] * middle)));
    }
  }
  return out;
}

export function prepareFrost(home, percent) {
  const image = frostImage(percent);
  if (image.startsWith("mods/")) return image;
  const dest = join(home, image), folder = dirname(dest);
  for (const dir of [join(home, "data"), folder]) {
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw new Error("Invalid glass data directory.");
  }
  const base = readFileSync(join(home, frostImage(16))), result = frostWebp(base, percent);
  const check = () => {
    const entry = lstatSync(dest, { throwIfNoEntry: false });
    if (!entry) return false;
    if (!entry.isFile() || entry.size !== result.length || !readFileSync(dest).equals(result))
      throw new Error("The glass image was modified. Kept it unchanged.");
    return true;
  };
  if (!check()) {
    const tmp = dest + "." + process.pid + ".tmp";
    writeFileSync(tmp, result, { flag: "wx", mode: 0o600 });
    try { linkSync(tmp, dest); }
    catch (error) { if (error.code !== "EEXIST" || !check()) throw error; }
    finally { unlinkSync(tmp); }
  }
  return image;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const home = fileURLToPath(new URL("../../", import.meta.url));
    console.log(JSON.stringify({ image: prepareFrost(home, Number(process.argv[2])) }));
  } catch (error) {
    console.log(JSON.stringify({ error: error.message })); process.exitCode = 1;
  }
}
