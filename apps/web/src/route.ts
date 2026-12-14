export function resultHash(mint: string, sizeUsd: number): string {
  return `#/?mint=${encodeURIComponent(mint)}&size=${sizeUsd}`;
}

/** A new check the user asked for adds a history entry, so Back returns to the previous result. Opening a link or going Back only tidies the URL. */
export function historyAction(currentHash: string, target: string, userInitiated: boolean): "push" | "replace" | "none" {
  if (currentHash === target) return "none";
  return userInitiated ? "push" : "replace";
}
