/** Cookie-authenticated dashboard writes must carry a same-service Origin header. */
export function sameServiceOrigin(originHeader: string | null, serviceOrigin: string): boolean {
  if (!originHeader) return false; // reject missing, unlike read-only widget routes
  try {
    return new URL(originHeader).origin === serviceOrigin;
  } catch {
    return false;
  }
}
