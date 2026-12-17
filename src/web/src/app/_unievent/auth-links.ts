export function authReturnTarget(next: string | null) {
  if (next && /^\/organiser\/events\/[A-Za-z0-9_-]+\/checkers$/.test(next)) return next;
  const allowedPaths = /^\/(?:me|admin\/(?:roles|organisations|accounts|audit)|events\/[^/?#]+|workspace(?:\/[^/?#]+)*)(?:\?[^#]*)?$/;
  return next && allowedPaths.test(next) && !next.includes("\\") ? next : null;
}

export function authHref(path: "/login" | "/register", next: string | null) {
  return next ? path + "?" + new URLSearchParams({ next }) : path;
}
