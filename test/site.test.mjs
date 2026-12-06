import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  build,
  esc,
  formatCheckedRange,
  formatKidText,
  hasPublishedPrice,
  layout,
  priceLine,
  truncateDescription,
} from "../scripts/build.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("priceLine formats per-person, mixed, per-sled, unspecified, and missing ranges", () => {
  assert.equal(priceLine({ priceMin: null, priceMax: null, priceBasis: null }), "Not published as a per-person range");
  assert.equal(priceLine({ priceMin: 119, priceMax: 739, priceBasis: "per-person" }), "$119–$739 per person");
  assert.equal(priceLine({ priceMin: 150, priceMax: null, priceBasis: "mixed" }), "From $150 per person");
  assert.equal(priceLine({ priceMin: 550, priceMax: 625, priceBasis: "per-sled" }), "$550–$625 per sled");
  assert.equal(priceLine({ priceMin: 749, priceMax: 849, priceBasis: "unspecified" }), "$749–$849");
  assert.equal(priceLine({ priceMin: null, priceMax: 300, priceBasis: "per-person" }), "Up to $300 per person");
});

test("hasPublishedPrice checks priceMin, priceMax, and numeric priceNote", () => {
  assert.equal(hasPublishedPrice({ priceMin: 100, priceMax: null, priceNote: null }), true);
  assert.equal(hasPublishedPrice({ priceMin: null, priceMax: 250, priceNote: null }), true);
  assert.equal(hasPublishedPrice({ priceMin: null, priceMax: null, priceNote: "$150 weight surcharge" }), true);
  assert.equal(hasPublishedPrice({ priceMin: null, priceMax: null, priceNote: "Call for rates" }), false);
  assert.equal(hasPublishedPrice({ priceMin: null, priceMax: null, priceNote: null }), false);
});

test("formatKidText preserves kidNote even when kidFriendly is null", () => {
  assert.equal(
    formatKidText({ kidFriendly: null, kidNote: "Suggested for younger children." }),
    "Suggested for younger children.",
  );
  assert.equal(formatKidText({ kidFriendly: null, kidNote: null }), "Not stated");
  assert.equal(
    formatKidText({ kidFriendly: true, kidNote: null }),
    "The site says children or families can take part.",
  );
  assert.equal(
    formatKidText({ kidFriendly: false, kidNote: null }),
    "The site limits or excludes children.",
  );
  assert.equal(
    formatKidText({ kidFriendly: true, kidNote: "Kids < 5 ride free" }),
    "Kids < 5 ride free",
  );
});

test("formatCheckedRange derives human-readable date ranges", () => {
  const mk = (...dates) => dates.map((retrieved) => ({ sources: [{ retrieved }] }));
  assert.equal(formatCheckedRange(mk("2026-11-19")), "19 November 2026");
  assert.equal(formatCheckedRange(mk("2026-11-19", "2026-11-28")), "19–28 November 2026");
  assert.equal(formatCheckedRange(mk("2026-11-28", "2026-12-03")), "28 November–3 December 2026");
  assert.equal(formatCheckedRange(mk("2026-12-28", "2027-01-03")), "28 December 2026–3 January 2027");
});

test("truncateDescription avoids mid-word cuts when possible", () => {
  const text = "Example Kennel in Fairbanks, Alaska: Guided winter dog sledding tours through boreal forest trails with hot cocoa and kennel visits for families and small groups.";
  const out = truncateDescription(text, 60);
  assert.ok(out.length <= 60);
  assert.ok(out.endsWith("…"));
  assert.equal(out, "Example Kennel in Fairbanks, Alaska: Guided winter dog…");
});

test("layout escapes < in JSON-LD script blocks", () => {
  const html = layout({
    title: "Test",
    description: "Desc",
    path: "/test.html",
    depth: 0,
    body: "<p>hi</p>",
    jsonLd: { name: "</script><script>alert(1)</script>" },
  });
  assert.ok(html.includes("\\u003c/script>"));
  assert.equal(html.includes("</script><script>alert(1)"), false);
  assert.equal(esc('a & <b "c">'), "a &amp; &lt;b &quot;c&quot;&gt;");
});

test("filters.js handles decimal prices (e.g. 199.99) and per-sled filtering", () => {
  const scriptSource = readFileSync(join(root, "src/filters.js"), "utf8");

  const makeCard = (dataset) => ({ dataset, hidden: false });
  const cards = [
    makeCard({ state: "AK", types: "ride-along", drive: "false", kid: "true", priceMin: "199.99", priceBasis: "per-person" }),
    makeCard({ state: "AK", types: "drive-your-own", drive: "true", kid: "", priceMin: "349.99", priceBasis: "per-person" }),
    makeCard({ state: "ID", types: "ride-along", drive: "false", kid: "true", priceMin: "550", priceBasis: "per-sled" }),
    makeCard({ state: "CO", types: "kennel-tour", drive: "", kid: "", priceMin: "75", priceBasis: "mixed" }),
  ];

  const listeners = {};
  const form = {
    elements: {
      state: { value: "" },
      type: { value: "" },
      drive: { value: "" },
      price: { value: "" },
      kid: { checked: false },
    },
    addEventListener(event, fn) {
      listeners[event] = fn;
    },
  };
  const count = { textContent: "" };
  const empty = { hidden: true };

  const document = {
    querySelector(sel) {
      if (sel === "[data-filters]") return form;
      if (sel === "[data-count]") return count;
      if (sel === "[data-empty]") return empty;
      return null;
    },
    querySelectorAll(sel) {
      return sel === "[data-operator]" ? cards : [];
    },
  };

  vm.runInNewContext(scriptSource, { document, setTimeout });
  assert.equal(count.textContent, "Showing 4 of 4 operators");

  form.elements.price.value = "100-199";
  listeners.input();
  assert.deepEqual(cards.map((c) => !c.hidden), [true, false, false, false]);

  form.elements.price.value = "200-349";
  listeners.input();
  assert.deepEqual(cards.map((c) => !c.hidden), [false, true, false, false]);

  form.elements.price.value = "under-100";
  listeners.input();
  assert.deepEqual(cards.map((c) => !c.hidden), [false, false, false, true]);

  form.elements.price.value = "unpublished";
  listeners.input();
  assert.deepEqual(cards.map((c) => !c.hidden), [false, false, true, false]);
});

test("build() renders derived dates, per-sled units, and null-kidFriendly kidNote", () => {
  const outDir = mkdtempSync(join(tmpdir(), "dog-sledding-tours-test-"));
  try {
    const result = build({ outDir });
    assert.equal(result.operatorsCount >= 94, true);

    const indexHtml = readFileSync(join(outDir, "index.html"), "utf8");
    assert.ok(indexHtml.includes("when checked on 19 November–6 December 2026"));

    const pawsHtml = readFileSync(join(outDir, "operators/paws-for-adventure.html"), "utf8");
    assert.ok(pawsHtml.includes("The 30-minute tour is suggested for younger children."));

    const priestHtml = readFileSync(join(outDir, "operators/priest-lake-huskies.html"), "utf8");
    assert.ok(priestHtml.includes("$550–$625 per sled"));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
