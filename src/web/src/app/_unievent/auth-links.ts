export function authReturnTarget(next: string | null) {
  if (!next || next.includes("\\")) return null;
  const exactRoutePatterns = [
    /^\/organiser\/events\/[A-Za-z0-9_-]+\/(?:checkers|ticket-types)$/,
    /^\/events\/[A-Za-z0-9_-]+\/tickets(?:\?[^#]*)?$/,
    /^\/orders\/[A-Za-z0-9_-]+(?:\?[^#]*)?$/,
    /^\/my-tickets(?:\/[A-Za-z0-9_-]+)?(?:\?[^#]*)?$/,
    /^\/payment-exceptions(?:\/[A-Za-z0-9_-]+)?(?:\?[^#]*)?$/,
    /^\/proposals(?:\/new|\/[A-Za-z0-9_-]+(?:\/edit)?)?(?:\?[^#]*)?$/,
    /^\/reviews(?:\/history|\/[A-Za-z0-9_-]+)?(?:\?[^#]*)?$/,
    /^\/scanner(?:\?[^#]*)?$/,
    /^\/(?:me|admin\/(?:roles|organisations|accounts|audit)|events\/[^/?#]+|workspace(?:\/[^/?#]+)*)(?:\?[^#]*)?$/,
  ];
  return exactRoutePatterns.some((pattern) => pattern.test(next)) ? next : null;
}

export function authHref(path: "/login" | "/register", next: string | null) {
  return next ? path + "?" + new URLSearchParams({ next }) : path;
}
