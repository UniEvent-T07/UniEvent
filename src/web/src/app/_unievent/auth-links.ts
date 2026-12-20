export function authReturnTarget(next: string | null) {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\") ||
    next.includes("#") ||
    /[\u0000-\u001F\u007F]/.test(next) ||
    /%(?:00|0a|0d)/i.test(next)
  ) {
    return null;
  }
  const [pathname] = next.split("?", 1);
  if (
    /%(?:2e|2f|5c)/i.test(pathname) ||
    pathname
      .split("/")
      .some((segment) => segment === "." || segment === "..")
  ) {
    return null;
  }
  const exactRoutePatterns = [
    /^\/organiser\/events\/[A-Za-z0-9_-]+\/(?:checkers|ticket-types)(?:\?[^#]*)?$/,
    /^\/events\/[A-Za-z0-9_-]+\/tickets(?:\?[^#]*)?$/,
    /^\/orders\/[A-Za-z0-9_-]+(?:\?[^#]*)?$/,
    /^\/my-tickets(?:\/[A-Za-z0-9_-]+)?(?:\?[^#]*)?$/,
    /^\/payment-exceptions(?:\/[A-Za-z0-9_-]+)?(?:\?[^#]*)?$/,
    /^\/proposals(?:\/new|\/[A-Za-z0-9_-]+(?:\/edit)?)?(?:\?[^#]*)?$/,
    /^\/reviews(?:\/history|\/[A-Za-z0-9_-]+)?(?:\?[^#]*)?$/,
    /^\/scanner(?:\?[^#]*)?$/,
    /^\/(?:me|admin\/(?:roles|organisations|accounts|audit)|events\/[A-Za-z0-9_-]+|workspace(?:\/[A-Za-z0-9_-]+){0,3})(?:\?[^#]*)?$/,
  ];
  return exactRoutePatterns.some((pattern) => pattern.test(next)) ? next : null;
}

export function authHref(path: "/login" | "/register", next: string | null) {
  return next ? path + "?" + new URLSearchParams({ next }) : path;
}
