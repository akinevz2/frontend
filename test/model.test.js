import assert from "node:assert/strict";
import { test } from "node:test";
import { buildWindows, flatten } from "../src/window/model.ts";

test("ids count only section objects; adjacent strings merge", () => {
  const [root] = buildWindows([
    {
      heading: "a",
      content: ["x", "y", { heading: "b" }, "z", { heading: "c" }],
    },
  ]);
  assert.equal(root.id, "0");
  assert.deepEqual(
    root.children.map((c) => c.kind),
    ["text", "window", "text", "window"],
  );
  assert.deepEqual(
    flatten([root]).map((n) => n.id),
    ["0", "0.0", "0.1"],
  );
});

test("embeds and banners become their own children", () => {
  const [root] = buildWindows([
    {
      heading: "m",
      content: [
        { title: "t", url: "https://x" },
        { banner: { image: "i", href: "h", lines: [] } },
      ],
    },
  ]);
  assert.deepEqual(
    root.children.map((c) => c.kind),
    ["embed", "banner"],
  );
});

test("a hint the prose triggers is summon-only; an untriggered hint is not", () => {
  const [root] = buildWindows([
    {
      heading: "lesson",
      theme: "open",
      content: [
        "[need a hint?](#triggered)",
        {
          heading: "Hint: triggered",
          kind: "hint",
          anchor: "triggered",
          content: "body",
        },
        {
          heading: "Hint: untriggered",
          kind: "hint",
          anchor: "untriggered",
          content: "body",
        },
      ],
    },
  ]);
  const windows = flatten([root]);
  const byId = (id) => windows.find((n) => n.id === id);
  assert.equal(
    byId("triggered").summonOnly,
    true,
    "the triggered hint renders no always-present revealable",
  );
  assert.equal(
    byId("untriggered").summonOnly,
    undefined,
    "an untriggered hint keeps its inline revealable",
  );
});

test("pages without hints skip the trigger scan untouched", () => {
  const [root] = buildWindows([
    { heading: "a", content: ["[link](#somewhere)"] },
  ]);
  assert.equal(
    flatten([root]).some((n) => n.summonOnly),
    false,
  );
});
