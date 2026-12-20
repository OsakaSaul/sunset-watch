// Prescience weights (row 6067). The whole forecast model is these numbers and the rules in forecast.js: nothing is
// learned, nothing is hidden. Change a weight here and every surface (Scan, /prescience, projects, fleet, PDF, MCP, CLI)
// moves together. Each number is the chance, from that one sign alone, that the item stops working or stops being
// supported within 6, 12 or 24 months. Signs combine as independent chances: 1 - (1 - a)(1 - b)...
// The back-test (scripts/forecast-backtest.mjs, data/forecast-backtest.json) measures how these rules would have done
// on things that really died; numbers without history behind them are marked "starting point" below.
export const WEIGHTS = {
  version: '1.0',
  horizons: [6, 12, 24],   // months

  // A published end date inside the horizon. The vendor or the project said so, with a date.
  dated: {
    api: 0.95,       // a vendor's announced shutdown date; a few are pushed back, so not 1
    model: 0.95,     // an AI model's announced retirement date
    runtime: 1,      // end of life of a runtime or framework release line is fixed when it is published
    library: 1,      // the same, for a front-end library or server a website shows
  },

  // Signs without a date. [6, 12, 24] months. Starting points, checked against the back-test where history exists.
  signs: {
    api_moved: [0.15, 0.3, 0.5],          // the vendor moved the API to a new address or version, no end date yet
    deprecated: [0.2, 0.35, 0.55],         // the maintainer marks the package version deprecated
    abandoned: [0.1, 0.2, 0.35],           // no release for `abandoned_months`, or the repository is archived
    behind: [0.02, 0.05, 0.1],             // a major version or more behind the latest release
    vendor_at_risk: [0.15, 0.25, 0.4],     // vendor health "at risk" (several dated public warning signs)
    vendor_watch: [0.05, 0.1, 0.18],       // vendor health "watch" (one dated public warning sign)
    runtime_header: [0.3, 0.5, 0.7],       // Runtime Watch saw a Sunset, Deprecation or 410 Gone answer from the API
  },
  abandoned_months: 24,

  // Lanes. "Dies for sure" = a published end date inside 24 months (or already passed).
  // "Likely" = no date, but the 24-month chance is at least `likely`. Everything else is "Safe for now".
  lanes: { likely: 0.3 },
  cap: 0.99,   // nothing without a published date is ever shown as certain
};
