export function isOnlineInkRegion(region: string): boolean {
  if (region === 'stem' || region === 'prompt') return true
  if (!region.startsWith('option:')) return false
  const bytes = new TextEncoder().encode(region.slice(7)).length
  return bytes >= 1 && bytes <= 256
}
