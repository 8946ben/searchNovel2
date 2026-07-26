import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import test from "node:test";

async function render(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${pathname}`, { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

async function requestWorker(request) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-request`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    request,
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

async function waitFor(url, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

test("server-renders the Miwen discovery interface", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<title>觅文/);
  assert.match(html, /让 Agent 寻书/);
  assert.match(html, /关系网络/);
  assert.match(html, /本轮偏好/);
  assert.match(html, /本地 SQLite 书库/);
  assert.match(html, /发表时间/);
  assert.match(html, /最近三个月/);
  assert.match(html, /最低字数/);
  assert.match(html, /五万字以上/);
  assert.match(html, /1万收藏以上/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});

test("server-renders the tag management route", async () => {
  const response = await render("/tags");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /标签管理/);
  assert.match(html, /首页基础筛选/);
  assert.match(html, /发表时间标签/);
  assert.match(html, /创建自定义区间/);
  assert.match(html, /字数与收藏数筛选标签/);
  assert.match(html, /逐项选择哪些基础标签显示在首页/);
  assert.match(html, /279/);
});

test("server-renders the local library management route", async () => {
  const response = await render("/library");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /整理你的本地书库/);
  assert.match(html, /从晋江导入/);
  assert.match(html, /手动新增/);
  assert.match(html, /后台同步/);
});

test("agent only returns book references from searched candidates", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input) === "https://agent.example.com/chat/completions") {
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              content: "可以先看《虚构小说》，它更接近你的条件。",
              recommendedBookIds: ["jjwxc:real", "jjwxc:invented"],
            }),
          },
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return originalFetch(input, init);
  };
  try {
    const response = await requestWorker(new Request("http://localhost/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        config: {
          provider: "compatible",
          model: "test-model",
          endpoint: "https://agent.example.com/chat/completions",
          apiKey: "test-only",
          depth: "balanced",
        },
        messages: [{ role: "user", content: "推荐一本" }],
        context: {
          candidateBooks: [{ id: "jjwxc:real", title: "真实候选", author: "测试作者" }],
        },
      }),
    }));
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.deepEqual(data.recommendedBookIds, ["jjwxc:real"]);
    assert.match(data.content, /真实候选/);
    assert.doesNotMatch(data.content, /虚构小说/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("keeps SQLite data and external source credentials separated", async () => {
  const [page, networkPage, tagPage, libraryPage, tagCatalog, jjwxcTags, service, launcher, broker] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/NovelNetwork.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/tags/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/library/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/tagCatalog.ts", import.meta.url), "utf8"),
    readFile(new URL("../data/jjwxc-tags.json", import.meta.url), "utf8"),
    readFile(new URL("../scripts/local-data-service.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/local-runner.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/jjwxc-browser-broker.ps1", import.meta.url), "utf8"),
  ]);
  assert.match(page, /eligibleCount/);
  assert.doesNotMatch(page, /Agent 推荐理由/);
  assert.doesNotMatch(networkPage, /Agent 推荐理由/);
  assert.doesNotMatch(page, /去原站看看/);
  assert.doesNotMatch(networkPage, /去原站看看/);
  assert.match(networkPage, /add-tag-chip/);
  assert.match(networkPage, /commonTags/);
  assert.match(networkPage, /NEIGHBOR_COUNT = 3/);
  assert.match(networkPage, /rotatePoint/);
  assert.match(networkPage, /goldenAngle/);
  assert.match(networkPage, /\? 10 : canvasSize\.width < 1000 \? 14 : 18/);
  assert.match(networkPage, /archive-drawer/);
  assert.match(networkPage, /onUnarchive/);
  assert.match(networkPage, /network-detail-drag-handle/);
  assert.match(networkPage, /beginDetailDrag/);
  assert.match(networkPage, /clampDetailPosition/);
  assert.match(networkPage, /network-detail-resize-handle/);
  assert.match(networkPage, /beginDetailResize/);
  assert.match(networkPage, /resizeDetailPanel/);
  assert.match(networkPage, /detailFontSize/);
  assert.match(networkPage, /调整详情字号/);
  assert.match(networkPage, /visibleBooks\.map/);
  assert.doesNotMatch(networkPage, /\{activeBooks\.map/);
  assert.match(page, /loadFullLocalLibrary/);
  assert.match(page, /api\/library\?limit=200/);
  assert.doesNotMatch(networkPage, /preference-core/);
  assert.doesNotMatch(networkPage, /节点越近，和本轮偏好越相似/);
  assert.ok(networkPage.indexOf("jjwxc-primary-facts") < networkPage.indexOf("detail-copy"));
  assert.ok(networkPage.indexOf("network-book-tags") < networkPage.indexOf("jjwxc-detail-grid secondary"));
  assert.match(page, /连接 \/ 登录晋江/);
  assert.match(page, /后台自动同步/);
  assert.match(page, /updateBackgroundSync/);
  assert.match(page, /coreTagGroups/);
  assert.match(page, /publishedAfter/);
  assert.match(page, /candidateBooks/);
  assert.match(page, /MessageContent/);
  assert.match(page, /focusBookFromChat/);
  assert.match(page, /agentCollapsed/);
  assert.match(page, /agent-panel-body/);
  assert.match(page, /sync-progress-card/);
  assert.match(page, /本地同步更新进度/);
  assert.match(page, /本书均已更新/);
  assert.match(page, /detectRelativeTimeTag/);
  assert.match(page, /visibleCoreTagGroups/);
  assert.match(page, /minWordCount/);
  assert.match(page, /minFavoriteCount/);
  assert.match(page, /function passesActiveNumericFilters/);
  assert.match(page, /function passesActiveTagFilters/);
  assert.match(page, /selectedInGroup/);
  assert.match(page, /function passesActivePublicationFilter/);
  assert.match(page, /Number\.isFinite\(wordCount\)/);
  assert.match(page, /archived \|\| \(/);
  assert.match(page, /当前条件下已载入/);
  assert.match(networkPage, /focusTarget/);
  assert.doesNotMatch(page, /无CP \/ 百合/);
  assert.match(tagPage, /标签管理/);
  assert.match(tagPage, /固定到首页/);
  assert.match(libraryPage, /api\/library\/refresh/);
  assert.match(libraryPage, /confirm: true/);
  assert.match(tagCatalog, /原创性/);
  assert.match(tagCatalog, /儿童小说/);
  assert.match(tagCatalog, /TIME_PRESET_TAGS/);
  assert.match(tagCatalog, /miwen-custom-time-tags/);
  assert.match(tagCatalog, /miwen-visible-core-tags/);
  assert.match(tagCatalog, /WORD_COUNT_FILTER_TAGS/);
  assert.match(tagCatalog, /FAVORITE_COUNT_FILTER_TAGS/);
  assert.equal(JSON.parse(jjwxcTags).length, 279);
  assert.match(service, /before\.length <= 50/);
  assert.match(service, /detailEnriched >= 12/);
  assert.match(service, /scheduleBackgroundDetailSync\(importedBookIds\)/);
  assert.match(service, /DETAIL_REFRESH_INTERVAL_MS = 24 \* 60 \* 60 \* 1000/);
  assert.match(service, /JJWXC_REQUEST_INTERVAL_MS = 300/);
  assert.match(service, /DETAIL_MAINTENANCE_SCAN_INTERVAL_MS = 60 \* 60 \* 1000/);
  assert.match(service, /needsBackgroundDetailRefresh/);
  assert.match(service, /scheduleLibraryDetailMaintenance/);
  assert.match(service, /hasStoredJjwxcDetail\(existing\)/);
  assert.match(page, /api\/book\/detail\?bookId=/);
  assert.match(service, /CREATE TABLE IF NOT EXISTS detail_sync_queue/);
  assert.match(service, /\["百合", "3"\]/);
  assert.match(service, /\["无CP", "5"\]/);
  assert.match(service, /connectOverCDP/);
  assert.match(service, /browser-launch\.request\.json/);
  assert.match(service, /source-preferences\.json/);
  assert.match(service, /foreground \|\| !sourcePreferences\.backgroundSync/);
  assert.doesNotMatch(service, /spawn\(executablePath/);
  assert.match(service, /browser-profile["'], ["']jjwxc-v4/);
  assert.doesNotMatch(service, /password\s*=|cookie\s*=/i);
  assert.match(launcher, /local-data-service\.mjs/);
  assert.match(launcher, /41766/);
  assert.match(broker, /Start-Process -FilePath \$browser\.Path/);
  assert.match(broker, /remote-debugging-port/);
  assert.match(broker, /--start-minimized/);
  assert.match(broker, /Microsoft\\Edge/);
  assert.match(broker, /json\/version/);
});

test("local catalog excludes books after a user action", async (t) => {
  const root = path.resolve(new URL("..", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"));
  const dataDir = await mkdtemp(path.join(root, ".test-data-"));
  const port = 43000 + (process.pid % 1000);
  const child = spawn(process.execPath, ["scripts/local-data-service.mjs"], {
    cwd: root,
    env: { ...process.env, MIWEN_DATA_DIR: dataDir, MIWEN_DATA_PORT: String(port) },
    stdio: "ignore",
  });
  t.after(async () => {
    child.kill();
    await new Promise((resolve) => setTimeout(resolve, 150));
    await rm(dataDir, { recursive: true, force: true });
  });

  await waitFor(`http://127.0.0.1:${port}/health`);
  const database = new DatabaseSync(path.join(dataDir, "data", "miwen.sqlite"));
  const detailColumns = new Set(database.prepare("PRAGMA table_info(novels)").all().map((column) => column.name));
  for (const column of ["updated_at", "article_view", "series", "non_v_avg_clicks", "review_count", "favorite_count", "nutrition_count", "overlord_rank", "detail_fetched_at"]) {
    assert.ok(detailColumns.has(column), `missing detail column ${column}`);
  }
  const detailQueueColumns = new Set(database.prepare("PRAGMA table_info(detail_sync_queue)").all().map((column) => column.name));
  for (const column of ["book_id", "status", "attempts", "last_error", "created_at", "updated_at"]) {
    assert.ok(detailQueueColumns.has(column), `missing detail queue column ${column}`);
  }
  database.prepare(`
    INSERT INTO novels (
      id, source, external_id, title, author, url, category, status,
      word_count, favorite_count, score, published_at, updated_at, description,
      article_view, detail_fetched_at, tags_json, fetched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "jjwxc:fixture", "jjwxc", "fixture", "测试书", "测试作者",
    "https://www.jjwxc.net/onebook.php?novelid=1", "原创-百合-幻想未来-科幻-女主",
    "完结", 120000, 2500, 1000, "2026-01-01", "2026-07-20 12:00:00",
    "这是已经保存在 SQLite 中的详情文案。", "女主",
    new Date().toISOString(),
    JSON.stringify(["百合", "女主", "科幻"]),
    new Date().toISOString(),
  );
  database.close();

  const headers = { Origin: "http://127.0.0.1:41757", "X-Miwen-Local": "1" };
  const defaultPreferences = await fetch(`http://127.0.0.1:${port}/api/source/jjwxc/preferences`, { headers }).then((response) => response.json());
  assert.equal(defaultPreferences.backgroundSync, true);
  const initialDetailSync = await fetch(`http://127.0.0.1:${port}/api/source/jjwxc/detail-sync`, { headers }).then((response) => response.json());
  assert.equal(initialDetailSync.pending, 0);
  assert.equal(initialDetailSync.running, false);
  assert.equal(initialDetailSync.libraryTotal, 1);
  assert.equal(initialDetailSync.maintenanceDue, 0);
  assert.equal(initialDetailSync.maintenanceUpToDate, 1);
  const storedDetail = await fetch(`http://127.0.0.1:${port}/api/book/detail?bookId=${encodeURIComponent("jjwxc:fixture")}`, { headers }).then((response) => response.json());
  assert.equal(storedDetail.source, "sqlite");
  assert.equal(storedDetail.updated, false);
  assert.equal(storedDetail.book.description, "这是已经保存在 SQLite 中的详情文案。");
  const disableBackground = await fetch(`http://127.0.0.1:${port}/api/source/jjwxc/preferences`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ backgroundSync: false }),
  });
  assert.equal(disableBackground.status, 200);
  assert.equal((await disableBackground.json()).backgroundSync, false);
  const savedPreferences = JSON.parse(await readFile(path.join(dataDir, "source-preferences.json"), "utf8"));
  assert.equal(savedPreferences.backgroundSync, false);
  await fetch(`http://127.0.0.1:${port}/api/source/jjwxc/preferences`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ backgroundSync: true }),
  });

  const before = await fetch(`http://127.0.0.1:${port}/api/catalog?tag=${encodeURIComponent("女主")}`, { headers }).then((response) => response.json());
  assert.equal(before.eligibleCount, 1);
  assert.equal(before.books[0].title, "测试书");

  const inRange = await fetch(`http://127.0.0.1:${port}/api/catalog?tag=${encodeURIComponent("女主")}&publishedAfter=2025-12-01&publishedBefore=2026-01-31`, { headers }).then((response) => response.json());
  assert.equal(inRange.eligibleCount, 1);
  const wrongOrientation = await fetch(`http://127.0.0.1:${port}/api/catalog?tag=${encodeURIComponent("无CP")}&tag=${encodeURIComponent("女主")}`, { headers }).then((response) => response.json());
  assert.equal(wrongOrientation.eligibleCount, 0);
  const sameGroupAlternative = await fetch(`http://127.0.0.1:${port}/api/catalog?tag=${encodeURIComponent("无CP")}&tag=${encodeURIComponent("百合")}&tag=${encodeURIComponent("女主")}`, { headers }).then((response) => response.json());
  assert.equal(sameGroupAlternative.eligibleCount, 1);
  const outsideRange = await fetch(`http://127.0.0.1:${port}/api/catalog?tag=${encodeURIComponent("女主")}&publishedAfter=2026-02-01`, { headers }).then((response) => response.json());
  assert.equal(outsideRange.eligibleCount, 0);
  const invalidRange = await fetch(`http://127.0.0.1:${port}/api/catalog?publishedAfter=2026-02-01&publishedBefore=2026-01-01`, { headers });
  assert.equal(invalidRange.status, 400);
  const minimumWords = await fetch(`http://127.0.0.1:${port}/api/catalog?minWordCount=100000`, { headers }).then((response) => response.json());
  assert.equal(minimumWords.eligibleCount, 1);
  const tooManyWords = await fetch(`http://127.0.0.1:${port}/api/catalog?minWordCount=200000`, { headers }).then((response) => response.json());
  assert.equal(tooManyWords.eligibleCount, 0);
  const minimumFavorites = await fetch(`http://127.0.0.1:${port}/api/catalog?minFavoriteCount=2000`, { headers }).then((response) => response.json());
  assert.equal(minimumFavorites.eligibleCount, 1);
  const tooManyFavorites = await fetch(`http://127.0.0.1:${port}/api/catalog?minFavoriteCount=5000`, { headers }).then((response) => response.json());
  assert.equal(tooManyFavorites.eligibleCount, 0);
  const invalidMinimum = await fetch(`http://127.0.0.1:${port}/api/catalog?minWordCount=not-a-number`, { headers });
  assert.equal(invalidMinimum.status, 400);

  const action = await fetch(`http://127.0.0.1:${port}/api/action`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ bookId: "jjwxc:fixture", favorite: true }),
  });
  assert.equal(action.status, 200);

  const after = await fetch(`http://127.0.0.1:${port}/api/catalog?tag=${encodeURIComponent("女主")}`, { headers }).then((response) => response.json());
  assert.equal(after.eligibleCount, 0);

  const createdResponse = await fetch(`http://127.0.0.1:${port}/api/library/save`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "本地测试小说",
      author: "测试作者",
      url: "https://example.com/test-book",
      category: "科幻",
      status: "完结",
      wordCount: "123456",
      description: "用于验证管理接口的测试记录。",
      tags: "无CP，女主，科幻",
    }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  assert.match(created.book.id, /^manual:/);

  const tagResponse = await fetch(`http://127.0.0.1:${port}/api/action`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ bookId: created.book.id, userTags: [" 私藏 ", "私藏", "追更"] }),
  });
  assert.equal(tagResponse.status, 200);

  const library = await fetch(`http://127.0.0.1:${port}/api/library?query=${encodeURIComponent("本地测试")}`, { headers }).then((response) => response.json());
  assert.equal(library.total, 1);
  assert.equal(library.books[0].details.wordCount, 123456);
  assert.deepEqual(library.books[0].userTags, ["私藏", "追更"]);
  assert.equal(library.stats.total, 2);

  const editedResponse = await fetch(`http://127.0.0.1:${port}/api/library/save`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      id: created.book.id,
      title: "本地测试小说（修订）",
      author: "测试作者",
      url: "https://example.com/test-book",
      category: "科幻",
      status: "完结",
      wordCount: 130000,
      description: "已修订。",
      tags: ["无CP", "女主"],
    }),
  });
  assert.equal(editedResponse.status, 200);

  const deletedResponse = await fetch(`http://127.0.0.1:${port}/api/library/delete`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ id: created.book.id, confirm: true }),
  });
  assert.equal(deletedResponse.status, 200);
  const deletedLookup = await fetch(`http://127.0.0.1:${port}/api/library?query=${encodeURIComponent("本地测试")}`, { headers }).then((response) => response.json());
  assert.equal(deletedLookup.total, 0);
});
