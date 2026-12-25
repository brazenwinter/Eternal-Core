// Core 3.3.0 (3.2.0 tour P3, "maximize content"): the Player card sizes its picture by the picture it drew.

/** A cover at least 4:3 wide is shown wide (a video podcast's 16:9 picture from YouTube Music). */
export function isWideArt(width: number, height: number): boolean {
  return width > 0 && height > 0 && width / height >= 4 / 3;
}
