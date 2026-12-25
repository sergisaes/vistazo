/** Glob → RegExp: `*`, `**`, `?` and `{a,b}`. */
export const globRe = (g) =>
  new RegExp(
    "^" +
      g
        .replace(/[.+^$()|[\]\\]/g, "\\$&")
        .replace(/\{([^{}]*)\}/g, (_, x) => `(?:${x.split(",").join("|")})`)
        .replace(/\*\*\//g, "\u0000")
        .replace(/\*\*/g, "\u0001")
        .replace(/\*/g, "[^/]*")
        .replace(/(^|[^(])\?/g, "$1[^/]")
        .replace(/\u0000/g, "(?:.*/)?")
        .replace(/\u0001/g, ".*") +
      "$",
  );
