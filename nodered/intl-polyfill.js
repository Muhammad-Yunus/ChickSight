if (typeof globalThis.Intl === "undefined") {
  globalThis.Intl = {
    PluralRules: function (_locale, opts) {
      return {
        select: function (n) { return Math.abs(n) === 1 ? "one" : "other"; },
        resolvedOptions: function () { return { locale: "en", type: (opts && opts.type) || "cardinal", minimumIntegerDigits: 1, minimumFractionDigits: 0, maximumFractionDigits: 3, pluralCategories: ["one", "other"] }; }
      };
    },
    DateTimeFormat: function (_locale, _opts) {
      return {
        format: function (d) { var dt = new Date(d); return isNaN(dt) ? String(d) : dt.toISOString().slice(0, 19).replace("T", " "); },
        resolvedOptions: function () { return { locale: "en", calendar: "gregory", numberingSystem: "latn", timeZone: "UTC" }; }
      };
    },
    NumberFormat: function () {
      return {
        format: function (n) { return String(n); },
        resolvedOptions: function () { return { locale: "en", numberingSystem: "latn", style: "decimal" }; }
      };
    },
    Collator: function () {
      return {
        compare: function (a, b) { a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; },
        resolvedOptions: function () { return { locale: "en", usage: "sort", sensitivity: "variant", ignorePunctuation: false, collation: "default" }; }
      };
    }
  };
}