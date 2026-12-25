import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { parseHTML } from "linkedom";
import * as score from "../site/score.mjs";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function page(community = false, options = {}) {
  const { document, window } = parseHTML(
    readFileSync(
      new URL(
        community ? "../site/community/index.html" : "../site/index.html",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const storage = new Map(
      options.draft
        ? [["agent-hours-community-draft", JSON.stringify(options.draft)]]
        : [],
    ),
    calls = [];
  const context = vm.createContext({
    document,
    ...score,
    console,
    Blob,
    URL,
    setTimeout,
    clearTimeout,
    TextEncoder,
    crypto: { randomUUID: () => options.uuid?.() ?? "12345678-1234-4123-8123-123456789abc" },
    sessionStorage: {
      setItem: (k, v) => storage.set(k, v),
      getItem: (k) => storage.get(k),
      removeItem: (k) => storage.delete(k),
    },
    location: { assign: (url) => calls.push({ navigate: url }) },
    fetch: async (url, init = {}) => {
      calls.push({ url, ...init });
      if (options.offline) throw new Error("offline");
      if (init.method === "POST" && options.postResponse)
        return options.postResponse();
      return {
        ok: true,
        json: async () =>
          url.endsWith("config")
            ? { enabled: true, turnstile_site_key: "test-site-key" }
            : url.endsWith("session")
              ? {
                  authenticated: true,
                  user: { login: "tester" },
                  csrf_token: "csrf-test",
                  quota: options.quota || {
                    used: 0,
                    remaining: 5,
                    next_slot_at: null,
                  },
                  scores: options.ownScores || [],
                }
              : url.includes("?scope=")
                ? { scores: options.rows || [] }
                : {
                    ok: true,
                    quota: { used: 1, remaining: 4, next_slot_at: null },
                  },
      };
    },
    turnstile: {
      render: (_node, config) => {
        context.challenge = config;
        return "widget";
      },
      remove: () => {},
    },
  });
  if (options.coldChallenge) {
    // Browsers expose element IDs as window properties before the SDK loads.
    context.turnstile = document.getElementById("turnstile") ?? undefined;
  }
  const source = readFileSync(
    new URL(
      community ? "../site/community.js" : "../site/app.js",
      import.meta.url,
    ),
    "utf8",
  ).replace(/^import .*?;\n/s, "");
  vm.runInContext(source, context);
  await tick();
  return {
    document,
    context,
    storage,
    calls,
    $: (id) => document.getElementById(id),
    fire: (id, type = "click", props = {}) =>
      document
        .getElementById(id)
        .dispatchEvent(Object.assign(new window.Event(type), props)),
    tick,
  };
}
test("a cold community page loads the challenge SDK before enabling a post", async () => {
  const p = await page(true, { coldChallenge: true });
  p.$("score-json").value = JSON.stringify(score.EXAMPLE);
  p.fire("import");
  p.fire("intend-post");
  await p.tick();
  const scripts = p.document.head.querySelectorAll("script[src^='https://challenges.cloudflare.com/']");
  assert.equal(scripts.length, 1, "the SDK must load even with browser named-element globals");
  assert.equal(p.$("post-score").disabled, true);
  p.context.turnstile = {
    render: (node, config) => {
      assert.ok(node && node.parentNode, "render into an attached challenge container");
      p.context.challenge = config;
      return "cold-widget";
    },
    remove: () => {},
  };
  scripts[0].onload();
  await p.tick();
  assert.equal(p.$("post-score").hidden, false);
  assert.equal(p.$("post-score").disabled, true);
  p.context.challenge.callback("synthetic-token");
  assert.equal(p.$("post-score").disabled, false);
  assert.equal(p.calls.filter(call => call.method === "POST").length, 0);
});

test("homepage starts local and empty; imported scores need a share click for tab handoff", async () => {
  const p = await page();
  assert.equal(p.$("nerds").hasAttribute("open"), false);
  assert.equal(p.$("upload-tab").getAttribute("aria-selected"), "true");
  assert.equal(p.$("score-result").hidden, true);
  p.$("score-json").value = JSON.stringify(score.EXAMPLE);
  p.fire("import");
  assert.equal(p.$("share-actions").hidden, false);
  assert.equal(p.storage.size, 0);
  assert.equal(p.calls.length, 0);
  p.fire("share-community");
  assert.equal(p.storage.size, 1);
  assert.deepEqual(p.calls, [{ navigate: "/community/" }]);
  p.$("score-json").value = "{";
  p.fire("import");
  assert.equal(p.$("share-actions").hidden, true);
  assert.equal(p.$("score-result").hidden, true);
});
test("demo tab computes one combined card and never offers publishing", async () => {
  const p = await page();
  p.fire("preview-tab");
  assert.equal(p.$("upload-panel").hidden, true);
  assert.match(p.$("preview-math").textContent, /12 agent hours/);
  assert.equal(p.$("share-actions").hidden, true);
  p.fire("share-community");
  assert.equal(p.storage.size, 0);
  assert.equal(p.calls.length, 0);
});
test("community draft is only posted after challenge and explicit final confirmation", async () => {
  const p = await page(true, { draft: score.EXAMPLE });
  assert.equal(p.$("post-score").hidden, true);
  assert.equal(
    p.calls.some((c) => c.method === "POST"),
    false,
  );
  p.fire("intend-post");
  await p.tick();
  p.context.challenge.callback("challenge-token");
  assert.equal(p.$("post-score").disabled, false);
  assert.equal(
    p.calls.some((c) => c.method === "POST"),
    false,
  );
  p.fire("post-score");
  await p.tick();
  const request = p.calls.find((c) => c.method === "POST");
  assert.equal(request.url, "/api/community/scores");
  assert.equal(request.headers["X-CSRF-Token"], "csrf-test");
  const body = JSON.parse(request.body);
  assert.equal(body.score.leverage, null);
  assert.equal(body.turnstile_token, "challenge-token");
  assert.equal(p.storage.size, 0);
});
test("API outage leaves local community preview working", async () => {
  const p = await page(true, { offline: true });
  p.$("score-json").value = JSON.stringify(score.EXAMPLE);
  p.fire("import");
  assert.equal(p.$("draft-review").hidden, false);
  assert.equal(p.$("intend-post").disabled, true);
  assert.match(p.$("service-status").textContent, /unavailable/);
});
test("community review shows readable public fields while exact JSON starts closed", async () => {
  const p = await page(true, { draft: score.EXAMPLE });
  const summary = p.$("draft-review").querySelector("dl");
  assert.ok(summary, "Public fields need a readable summary");
  assert.deepEqual(
    Array.from(summary.querySelectorAll("dt"), (node) => node.textContent),
    [
      "Provider",
      "Agent hours / day",
      "Total agent hours",
      "Peak day",
      "Completed turns",
      "Active days",
      "Date window",
      "Timezone",
      "Sessions",
      "Tracker version",
      "Method version",
    ],
  );
  assert.deepEqual(
    Array.from(summary.querySelectorAll("dd"), (node) => node.textContent),
    [
      "Codex",
      "12.4",
      "372",
      "28.6 hours",
      "486",
      "26 of 30 days",
      "2026-08-10 to 2026-09-08",
      "UTC",
      "Interactive only",
      "0.2.0",
      "1",
    ],
  );
  const disclosure = p.$("public-fields").closest("details");
  assert.ok(disclosure, "Exact JSON belongs in a disclosure");
  assert.equal(disclosure.hasAttribute("open"), false);
  assert.deepEqual(JSON.parse(p.$("public-fields").textContent), score.EXAMPLE);
});
test("fifth accepted post blocks posting and shows the server time", async () => {
  const p = await page(true, {
    draft: score.EXAMPLE,
    quota: { used: 5, remaining: 0, next_slot_at: "2026-10-01T12:00:00Z" },
  });
  assert.equal(p.$("intend-post").disabled, true);
  assert.match(p.$("quota-status").textContent, /2026-10-01T12:00:00Z/);
});
test("fourth-post warning stays visible when there is no draft to review", async () => {
  const p = await page(true, {
    quota: { used: 4, remaining: 1, next_slot_at: "2026-10-01T12:00:00Z" },
  });
  assert.match(p.$("quota-status").textContent, /1 post left/);
  for (let node = p.$("quota-status"); node; node = node.parentElement)
    assert.equal(node.hidden, false);
});
test("public identity is rendered as text and scopes remain separate", async () => {
  const p = await page(true, {
    rows: [
      {
        login: "<img src=x onerror=alert(1)>",
        score: score.EXAMPLE,
        updated_at: "2026-09-09T00:00:00Z",
      },
    ],
  });
  assert.equal(p.$("score-rows").querySelector("img"), null);
  assert.match(p.$("score-rows").textContent, /<img/);
  p.fire("including-exec");
  await p.tick();
  assert.ok(
    p.calls.some((c) => c.url === "/api/community/scores?scope=including-exec&provider=codex"),
  );
});
test("keyboard arrows switch tabs; slow file reads cannot overwrite a later paste", async () => {
  const p = await page();
  p.fire("upload-tab", "keydown", { key: "ArrowRight" });
  assert.equal(p.$("preview-tab").getAttribute("aria-selected"), "true");
  p.fire("preview-tab", "keydown", { key: "Home" });
  let finish;
  Object.defineProperty(p.$("score-file"), "files", {
    value: [
      { size: 500, text: () => new Promise((resolve) => (finish = resolve)) },
    ],
  });
  p.fire("score-file", "change");
  p.$("score-json").value = "{";
  p.fire("score-json", "input");
  finish(JSON.stringify(score.EXAMPLE));
  await p.tick();
  assert.equal(p.$("share-actions").hidden, true);
  assert.equal(p.$("score-result").hidden, true);
});
test("editing a community score cancels the previous confirmation", async () => {
  const p = await page(true, { draft: score.EXAMPLE });
  p.fire("intend-post");
  await p.tick();
  const challenge = p.context.challenge;
  p.$("score-json").value = "{";
  p.fire("score-json", "input");
  challenge.callback("stale-token");
  p.fire("post-score");
  assert.equal(p.$("draft-review").hidden, true);
  assert.equal(
    p.calls.some((c) => c.method === "POST"),
    false,
  );
  assert.equal(p.storage.size, 0);
});
test("posting locks score edits until the result arrives", async () => {
  let finish;
  const p = await page(true, {
    draft: score.EXAMPLE,
    postResponse: () => new Promise((resolve) => (finish = resolve)),
  });
  p.fire("intend-post");
  await p.tick();
  p.context.challenge.callback("token");
  p.fire("post-score");
  assert.equal(p.$("score-json").disabled, true);
  assert.equal(p.$("score-file").disabled, true);
  assert.equal(p.$("clear-draft").disabled, true);
  finish({
    ok: true,
    json: async () => ({
      ok: true,
      quota: { used: 1, remaining: 4, next_slot_at: null },
    }),
  });
  await p.tick();
  assert.equal(p.$("score-json").disabled, false);
});
test("a failed post keeps the local score and reuses its request ID on retry", async () => {
  const p = await page(true, {
    draft: score.EXAMPLE,
    postResponse: () => {
      throw new Error("network failed");
    },
  });
  for (let i = 0; i < 2; i++) {
    p.fire("intend-post");
    await p.tick();
    p.context.challenge.callback("token" + i);
    p.fire("post-score");
    await p.tick();
  }
  const requests = p.calls
    .filter((c) => c.method === "POST")
    .map((c) => JSON.parse(c.body));
  assert.equal(requests.length, 2);
  assert.equal(requests[0].request_id, requests[1].request_id);
  assert.equal(p.$("draft-review").hidden, false);
});
test("successful posting bypasses cached board responses on its follow-up read", async () => {
  const p = await page(true, { draft: score.EXAMPLE });
  const initialRead = p.calls.find((call) => call.url.includes("?scope="));
  assert.equal(initialRead.cache, undefined);
  p.fire("intend-post");
  await p.tick();
  p.context.challenge.callback("token");
  p.fire("post-score");
  await p.tick();
  const reads = p.calls.filter((call) => call.url.includes("?scope="));
  assert.equal(reads.length, 2);
  assert.equal(reads[1].cache, "reload");
});
test("successful deletion bypasses cached board responses on its follow-up read", async () => {
  const p = await page(true, {
    ownScores: [
      {
        login: "tester",
        score: score.EXAMPLE,
        updated_at: "2026-09-09T00:00:00Z",
      },
    ],
  });
  p.$("own-scores").querySelector("button").click();
  await p.tick();
  assert.equal(p.calls.filter((call) => call.method === "DELETE").length, 1);
  const reads = p.calls.filter((call) => call.url.includes("?scope="));
  assert.equal(reads.length, 2);
  assert.equal(reads[1].cache, "reload");
});

const publicV2 = (provider) => ({ ...structuredClone(score.EXAMPLE), schema_version: 2, tracker_version: "0.3.0", provider });
test("provider commands and explicit demos identify each provider without enabling sharing", async () => {
  const p = await page();
  p.fire("preview-tab");
  for (const provider of ["claude", "all", "codex"]) {
    // Linkedom exposes select.value as a getter only.
    Object.defineProperty(p.$("command-provider"), "value", { value: provider, configurable: true });
    p.fire("command-provider", "change");
    assert.match(p.$("command").textContent, new RegExp(`--provider ${provider} --share --format json`));
    p.fire("preview-" + provider);
    assert.equal(p.$("preview-" + provider).getAttribute("aria-pressed"), "true");
    assert.match(p.$("preview-state").textContent, new RegExp(provider === "all" ? "Combined" : provider === "codex" ? "Codex" : "Claude"));
    assert.equal(p.$("share-actions").hidden, true);
    const card = decodeURIComponent(p.$("export-preview").src.split(",").slice(1).join(","));
    assert.ok(card.includes(provider === "all" ? "COMBINED (CODEX + CLAUDE)" : provider.toUpperCase()));
  }
  assert.equal(p.calls.length, 0);
  assert.equal(p.storage.size, 0);
});
test("v2 imports retain their provider through the explicit community handoff", async () => {
  const p = await page();
  const value = publicV2("claude");
  p.$("score-json").value = JSON.stringify(value);
  p.fire("import");
  assert.match(p.$("preview-state").textContent, /Claude/);
  assert.match(p.$("export-preview").alt, /Claude/);
  assert.equal(p.storage.size, 0);
  p.fire("share-community");
  assert.deepEqual(JSON.parse(p.storage.get("agent-hours-community-draft")), value);
});
test("community boards isolate all provider and scope combinations", async () => {
  const rows = [score.EXAMPLE, publicV2("claude"), publicV2("all")].flatMap(value => ["interactive-only", "including-exec"].map(scope => ({ login: "tester", score: { ...value, scope }, updated_at: "2026-09-09T00:00:00Z" })));
  const p = await page(true, { rows });
  assert.equal(p.$("score-rows").children.length, 1);
  assert.match(p.$("score-rows").textContent, /Codex/);
  for (const provider of ["claude", "all", "codex"]) {
    p.fire("board-" + provider);
    for (const scope of ["including-exec", "interactive-only"]) {
      p.fire(scope);
      await p.tick();
      assert.equal(p.$("score-rows").children.length, 1);
      assert.equal(p.calls.at(-1).url, `/api/community/scores?scope=${scope}&provider=${provider}`);
      assert.match(p.$("score-rows").textContent, new RegExp(provider === "all" ? "Combined" : provider === "claude" ? "Claude" : "Codex"));
    }
  }
});
test("own provider scores show identity and delete only the selected provider", async () => {
  const p = await page(true, { ownScores: [score.EXAMPLE, publicV2("claude"), publicV2("all")].map(value => ({ login: "tester", score: value })) });
  const buttons = p.$("own-scores").querySelectorAll("button");
  assert.equal(buttons.length, 3);
  assert.match(buttons[1].textContent, /Claude/);
  buttons[1].click();
  await p.tick();
  const deletion = p.calls.find(call => call.method === "DELETE");
  assert.deepEqual(JSON.parse(deletion.body), { scope: "interactive-only", provider: "claude" });
});


test("timing explanation distinguishes Codex estimates from Claude native duration", async () => {
  const p = await page();
  const copy = p.$("nerds").textContent.replace(/\s+/g, " ");
  assert.match(copy, /Codex caps each recorded event gap at 30 minutes and uses fallback estimates/);
  assert.match(copy, /Claude uses native main-session duration records and completed foreground-agent duration summaries, without the Codex gap cap/);
  assert.match(copy, /Missing Claude timing and untimed async launches contribute no runtime/);
  assert.doesNotMatch(copy, /Claude timing is estimated from transcript events/);
});

test("one score this browser cannot read does not hide the others", async () => {
  const unknown = structuredClone(score.EXAMPLE);
  unknown.window.timezone = "America/Newer_Than_This_Browser";
  const p = await page(true, {
    rows: ["alice", "bob", "carol"].map((login) => ({
      login,
      score: login === "bob" ? unknown : score.EXAMPLE,
      updated_at: "2026-09-09T00:00:00Z",
    })),
  });
  assert.equal(p.$("score-table").hidden, false);
  assert.match(p.$("score-rows").textContent, /alice.*carol/s);
  assert.doesNotMatch(p.$("score-rows").textContent, /bob/);
  assert.match(p.$("board-status").textContent, /can’t show 1 of the scores/);
});

test("a finished post leaves no Posting status for the next score", async () => {
  const p = await page(true, { draft: score.EXAMPLE });
  p.fire("intend-post");
  await p.tick();
  p.context.challenge.callback("token");
  p.fire("post-score");
  await p.tick();
  assert.match(p.$("import-status").textContent, /Your score is public/);
  assert.equal(p.$("post-status").textContent, "");
});

test("a delete in progress keeps its button disabled when the page redraws", async () => {
  const p = await page(true, { ownScores: [{ login: "tester", score: score.EXAMPLE, updated_at: "2026-09-09T00:00:00Z" }] });
  const button = p.$("own-scores").querySelector("button");
  button.click();
  p.fire("clear-draft");
  assert.equal(button.disabled, true);
  await p.tick();
  assert.equal(p.calls.filter((call) => call.method === "DELETE").length, 1);
});

test("deleting a score only renews the request ID of a draft for that same board", async () => {
  for (const [provider, renewed] of [["codex", true], ["claude", false]]) {
    let next = 0;
    const p = await page(true, {
      draft: score.EXAMPLE,
      uuid: () => `id-${++next}`,
      postResponse: () => {
        throw new Error("network failed");
      },
      ownScores: [{ login: "tester", score: provider === "codex" ? score.EXAMPLE : publicV2(provider), updated_at: "2026-09-09T00:00:00Z" }],
    });
    const post = async () => {
      p.fire("intend-post");
      await p.tick();
      p.context.challenge.callback("token");
      p.fire("post-score");
      await p.tick();
    };
    await post();
    p.$("own-scores").querySelector("button").click();
    await p.tick();
    await post();
    const [first, second] = p.calls.filter((c) => c.method === "POST").map((c) => JSON.parse(c.body).request_id);
    assert.equal(first !== second, renewed, provider);
  }
});

test("after a change every board is read fresh, even if the reply was lost", async () => {
  for (const postResponse of [undefined, () => { throw new Error("network failed"); }]) {
    const p = await page(true, { draft: score.EXAMPLE, postResponse });
    p.fire("board-claude");
    p.fire("intend-post");
    await p.tick();
    p.context.challenge.callback("token");
    p.fire("post-score");
    await p.tick();
    for (const id of ["board-codex", "board-claude", "including-exec"]) {
      p.fire(id);
      await p.tick();
      assert.equal(p.calls.filter((call) => call.url.includes("?scope=")).at(-1).cache, "reload", id);
    }
  }
});

test("a post deleted elsewhere is not called public and gets a new request ID", async () => {
  let next = 0;
  const p = await page(true, {
    draft: score.EXAMPLE,
    uuid: () => `id-${++next}`,
    postResponse: () => ({ ok: false, json: async () => ({ error: "request_gone", message: "This post was already deleted or replaced." }) }),
  });
  for (let i = 0; i < 2; i++) {
    p.fire("intend-post");
    await p.tick();
    p.context.challenge.callback("token" + i);
    p.fire("post-score");
    await p.tick();
    assert.match(p.$("post-status").textContent, /already deleted or replaced.*Try again to post it again/);
    assert.doesNotMatch(p.$("import-status").textContent, /is public/);
  }
  const ids = p.calls.filter((c) => c.method === "POST").map((c) => JSON.parse(c.body).request_id);
  assert.notEqual(ids[0], ids[1]);
});

test("own scores cannot be deleted while a post is in flight", async () => {
  let release;
  const p = await page(true, {
    draft: score.EXAMPLE,
    ownScores: [{ login: "tester", score: score.EXAMPLE, updated_at: "2026-09-09T00:00:00Z" }],
    postResponse: () => new Promise((resolve) => { release = resolve; }),
  });
  p.fire("intend-post");
  await p.tick();
  p.context.challenge.callback("token");
  p.fire("post-score");
  await p.tick();
  assert.equal(p.$("own-scores").querySelector("button").disabled, true);
  release({ ok: true, json: async () => ({ ok: true, quota: { used: 1, remaining: 4, next_slot_at: null } }) });
  await p.tick();
  await p.tick();
  assert.equal(p.$("own-scores").querySelector("button").disabled, false);
});
