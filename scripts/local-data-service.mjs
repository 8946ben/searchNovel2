import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";

const HOST = "127.0.0.1";
const PORT = Number(process.env.MIWEN_DATA_PORT || 41766);
const allowedOrigins = new Set([
  "http://127.0.0.1:41757",
  "http://localhost:41757",
]);
const localRoot = process.env.MIWEN_DATA_DIR
  ? path.resolve(process.env.MIWEN_DATA_DIR)
  : path.join(process.env.LOCALAPPDATA || path.resolve(".miwen-data"), "Miwen");
const databaseDir = path.join(localRoot, "data");
const profileDir = path.join(localRoot, "browser-profile", "jjwxc-v4");
const browserRequestPath = path.join(localRoot, "browser-launch.request.json");
const browserErrorPath = path.join(localRoot, "browser-launch.error.txt");
const sourcePreferencesPath = path.join(localRoot, "source-preferences.json");
const chromeDebugPort = 41765;
const JJWXC_REQUEST_INTERVAL_MS = 300;
const DETAIL_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DETAIL_MAINTENANCE_SCAN_INTERVAL_MS = 60 * 60 * 1000;
fs.mkdirSync(databaseDir, { recursive: true });
fs.mkdirSync(profileDir, { recursive: true });

function readSourcePreferences() {
  try {
    const saved = JSON.parse(fs.readFileSync(sourcePreferencesPath, "utf8"));
    return { backgroundSync: saved?.backgroundSync !== false };
  } catch {
    return { backgroundSync: true };
  }
}

let sourcePreferences = readSourcePreferences();

function saveSourcePreferences() {
  fs.writeFileSync(sourcePreferencesPath, JSON.stringify(sourcePreferences, null, 2), "utf8");
}

const db = new DatabaseSync(path.join(databaseDir, "miwen.sqlite"));
db.exec("PRAGMA journal_mode=WAL");
db.exec("PRAGMA foreign_keys=ON");
db.exec(`
  CREATE TABLE IF NOT EXISTS novels (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    url TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    word_count INTEGER NOT NULL DEFAULT 0,
    score INTEGER NOT NULL DEFAULT 0,
    published_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    article_view TEXT NOT NULL DEFAULT '',
    series TEXT NOT NULL DEFAULT '',
    non_v_avg_clicks INTEGER,
    review_count INTEGER,
    favorite_count INTEGER,
    nutrition_count INTEGER,
    overlord_rank INTEGER,
    detail_fetched_at TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    fetched_at TEXT NOT NULL,
    UNIQUE(source, external_id)
  )
`);
const novelColumns = new Set(db.prepare("PRAGMA table_info(novels)").all().map((column) => column.name));
const novelColumnMigrations = [
  ["updated_at", "TEXT NOT NULL DEFAULT ''"],
  ["article_view", "TEXT NOT NULL DEFAULT ''"],
  ["series", "TEXT NOT NULL DEFAULT ''"],
  ["non_v_avg_clicks", "INTEGER"],
  ["review_count", "INTEGER"],
  ["favorite_count", "INTEGER"],
  ["nutrition_count", "INTEGER"],
  ["overlord_rank", "INTEGER"],
  ["detail_fetched_at", "TEXT NOT NULL DEFAULT ''"],
];
for (const [column, definition] of novelColumnMigrations) {
  if (!novelColumns.has(column)) db.exec(`ALTER TABLE novels ADD COLUMN ${column} ${definition}`);
}
db.exec(`
  CREATE TABLE IF NOT EXISTS user_actions (
    book_id TEXT PRIMARY KEY,
    favorite INTEGER NOT NULL DEFAULT 0,
    uninterested INTEGER NOT NULL DEFAULT 0,
    liked INTEGER NOT NULL DEFAULT 0,
    user_tags_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS search_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    query_json TEXT NOT NULL,
    result_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS detail_sync_queue (
    book_id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`);
db.exec("CREATE INDEX IF NOT EXISTS novels_source_idx ON novels(source)");
db.exec("CREATE INDEX IF NOT EXISTS novels_fetched_idx ON novels(fetched_at DESC)");

const upsertNovel = db.prepare(`
  INSERT INTO novels (
    id, source, external_id, title, author, url, category, status,
    word_count, score, published_at, description, tags_json, fetched_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(source, external_id) DO UPDATE SET
    title=excluded.title,
    author=excluded.author,
    url=excluded.url,
    category=excluded.category,
    status=excluded.status,
    word_count=excluded.word_count,
    score=excluded.score,
    published_at=excluded.published_at,
    description=CASE WHEN excluded.description <> '' THEN excluded.description ELSE novels.description END,
    tags_json=excluded.tags_json,
    fetched_at=excluded.fetched_at
`);
const upsertAction = db.prepare(`
  INSERT INTO user_actions (book_id, favorite, uninterested, liked, user_tags_json, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(book_id) DO UPDATE SET
    favorite=excluded.favorite,
    uninterested=excluded.uninterested,
    liked=excluded.liked,
    user_tags_json=excluded.user_tags_json,
    updated_at=excluded.updated_at
`);
const insertRun = db.prepare(`
  INSERT INTO search_runs (source, query_json, result_count, status, message, created_at)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const getNovelById = db.prepare("SELECT * FROM novels WHERE id = ?");
const getAllJjwxcNovels = db.prepare("SELECT * FROM novels WHERE source = 'jjwxc' ORDER BY fetched_at ASC");
const updateLibraryNovel = db.prepare(`
  UPDATE novels SET
    title = ?,
    author = ?,
    url = ?,
    category = ?,
    status = ?,
    word_count = ?,
    description = ?,
    tags_json = ?,
    fetched_at = ?
  WHERE id = ?
`);
const deleteNovelAction = db.prepare("DELETE FROM user_actions WHERE book_id = ?");
const deleteNovel = db.prepare("DELETE FROM novels WHERE id = ?");
const updateNovelDetail = db.prepare(`
  UPDATE novels SET
    title = CASE WHEN ? <> '' THEN ? ELSE title END,
    author = CASE WHEN ? <> '' THEN ? ELSE author END,
    category = ?,
    status = ?,
    word_count = ?,
    score = ?,
    published_at = CASE WHEN ? <> '' THEN ? ELSE published_at END,
    updated_at = ?,
    description = ?,
    article_view = ?,
    series = ?,
    non_v_avg_clicks = ?,
    review_count = ?,
    favorite_count = ?,
    nutrition_count = ?,
    overlord_rank = ?,
    tags_json = ?,
    detail_fetched_at = ?
  WHERE id = ?
`);
const enqueueDetailSync = db.prepare(`
  INSERT INTO detail_sync_queue (book_id, status, attempts, last_error, created_at, updated_at)
  VALUES (?, 'pending', 0, '', ?, ?)
  ON CONFLICT(book_id) DO UPDATE SET
    status = 'pending',
    last_error = '',
    updated_at = excluded.updated_at
`);
const nextDetailSync = db.prepare(`
  SELECT q.book_id
  FROM detail_sync_queue q
  JOIN novels n ON n.id = q.book_id
  WHERE q.status = 'pending' AND n.source = 'jjwxc'
  ORDER BY CASE WHEN n.detail_fetched_at = '' THEN 0 ELSE 1 END, q.created_at ASC
  LIMIT 1
`);
const markDetailSyncRunning = db.prepare("UPDATE detail_sync_queue SET status = 'running', updated_at = ? WHERE book_id = ?");
const markDetailSyncPending = db.prepare("UPDATE detail_sync_queue SET status = 'pending', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE book_id = ?");
const markDetailSyncFailed = db.prepare("UPDATE detail_sync_queue SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE book_id = ?");
const deleteDetailSync = db.prepare("DELETE FROM detail_sync_queue WHERE book_id = ?");
const detailSyncCounts = db.prepare("SELECT status, COUNT(*) AS count FROM detail_sync_queue GROUP BY status");
db.exec("UPDATE detail_sync_queue SET status = 'pending' WHERE status = 'running'");

let browserContext = null;
let cdpBrowser = null;
let jjwxcPage = null;
let jjwxcDetailPage = null;
let searchInProgress = false;
let lastRequestAt = 0;
let rateLimitQueue = Promise.resolve();
let detailQueue = Promise.resolve();
let backgroundDetailWorkerRunning = false;
let backgroundDetailFetchInProgress = false;
let backgroundDetailPaused = false;
let backgroundDetailActiveBookId = "";
let backgroundDetailCompleted = 0;
let backgroundDetailFailed = 0;
let backgroundDetailLastError = "";
let detailMaintenanceTimer = null;
const detailRequests = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function json(res, status, body, origin = "") {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": allowedOrigins.has(origin) ? origin : "http://127.0.0.1:41757",
    Vary: "Origin",
  });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256_000) throw new Error("请求内容过大");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

const jjwxcTagCatalog = JSON.parse(
  fs.readFileSync(new URL("../data/jjwxc-tags.json", import.meta.url), "utf8"),
);
const platformTagIds = new Map(jjwxcTagCatalog.map((tag) => [tag.name, tag.id]));

const originalityFilters = new Map([
  ["原创", "1"], ["衍生", "2"],
]);
const orientationFilters = new Map([
  ["言情", "1"], ["纯爱", "2"], ["百合", "3"], ["无CP", "5"], ["多元", "6"],
]);
const viewFilters = new Map([
  ["男主", "1"], ["女主", "2"], ["主攻", "3"], ["主受", "4"],
  ["互攻", "5"], ["不明", "8"], ["其他", "9"], ["双视角", "12"], ["多视角", "13"],
]);
const eraFilters = new Map([
  ["近代现代", "1"], ["古色古香", "2"], ["架空历史", "4"], ["幻想未来", "5"],
]);
const typeFilters = new Map([
  ["爱情", "1"], ["武侠", "2"], ["奇幻", "3"], ["仙侠", "4"], ["游戏", "5"],
  ["传奇", "6"], ["科幻", "7"], ["童话", "8"], ["惊悚", "9"], ["悬疑", "10"],
  ["剧情", "16"], ["轻小说", "17"], ["东方衍生", "18"], ["西方衍生", "19"],
  ["古典衍生", "20"], ["其他衍生", "21"], ["儿歌", "22"], ["散文", "23"],
  ["寓言", "24"], ["童谣", "25"], ["儿童小说", "27"],
]);
const coreFilterNames = new Set([
  ...originalityFilters.keys(), ...orientationFilters.keys(), ...viewFilters.keys(),
  ...eraFilters.keys(), ...typeFilters.keys(),
]);
const platformOnlyTagIds = new Map(
  [...platformTagIds].filter(([tag]) => !coreFilterNames.has(tag)),
);

function normalizeTags(category, verifiedTags = []) {
  const parts = category.split("-").map((item) => item.trim()).filter(Boolean);
  const tags = new Set([...parts, ...verifiedTags]);
  return [...tags];
}

function rowToBook(row) {
  const tags = safeParseArray(row.tags_json);
  const mark = [...row.title][0] || "文";
  const isJjwxc = row.source === "jjwxc";
  const searchableTags = new Set([
    ...originalityFilters.keys(), ...orientationFilters.keys(), ...viewFilters.keys(),
    ...eraFilters.keys(), ...typeFilters.keys(), ...platformTagIds.keys(),
  ]);
  const hitText = tags.filter((tag) => searchableTags.has(tag)).slice(0, 5);
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    source: isJjwxc ? "晋江文学城" : "手动添加",
    sourceTone: isJjwxc ? "jj" : "local",
    meta: row.word_count >= 10000 ? `${(row.word_count / 10000).toFixed(1)} 万字` : `${row.word_count} 字`,
    status: row.status || "状态未知",
    baseMatch: Math.min(90, 68 + hitText.length * 5),
    tags,
    description: row.description || (isJjwxc
      ? "来自晋江文学城作品库的公开书目信息。打开原站可查看完整文案与最新章节状态。"
      : "这是一条手动添加到本地书库的书目。"),
    details: {
      category: row.category || "",
      view: row.article_view || "",
      series: row.series || "",
      status: row.status || "",
      wordCount: row.word_count || 0,
      nonVAvgClicks: row.non_v_avg_clicks ?? null,
      reviewCount: row.review_count ?? null,
      favoriteCount: row.favorite_count ?? null,
      nutritionCount: row.nutrition_count ?? null,
      score: row.score || 0,
      publishedAt: row.published_at || "",
      updatedAt: row.updated_at || "",
      overlordRank: row.overlord_rank ?? null,
      fetchedAt: row.detail_fetched_at || "",
    },
    reason: hitText.length
      ? `平台分类命中“${hitText.join("、")}”。这是本地书库初筛结果，Agent 会继续结合你的收藏与反馈调整排序。`
      : "该作品来自本轮晋江候选集，Agent 会根据平台分类和你的长期偏好继续评估。",
    cover: "cover-mist",
    mark,
    url: row.url,
  };
}

function rowToLibraryBook(row) {
  return {
    ...rowToBook(row),
    externalId: row.external_id,
    sourceId: row.source,
    fetchedAt: row.fetched_at,
    detailFetchedAt: row.detail_fetched_at || "",
    favorite: Boolean(row.favorite),
    uninterested: Boolean(row.uninterested),
    liked: Boolean(row.liked),
    userTags: safeParseArray(row.user_tags_json),
  };
}

function parseLibraryTags(value) {
  if (Array.isArray(value)) {
    return [...new Set(value.filter((tag) => typeof tag === "string").map((tag) => tag.trim()).filter(Boolean))].slice(0, 40);
  }
  if (typeof value === "string") {
    return [...new Set(value.split(/[,，、\n]/).map((tag) => tag.trim()).filter(Boolean))].slice(0, 40);
  }
  return [];
}

function cleanLibraryText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function cleanNonNegativeInteger(value) {
  const number = Number.parseInt(String(value ?? "0").replace(/[^\d]/g, ""), 10);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

function validateBookUrl(value) {
  try {
    const parsed = new URL(value);
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error();
    return parsed.href;
  } catch {
    throw new Error("请输入以 http:// 或 https:// 开头的书目链接。");
  }
}

function getLibraryPage(searchParams) {
  const query = cleanLibraryText(searchParams.get("query"), 100);
  const source = ["jjwxc", "manual"].includes(searchParams.get("source")) ? searchParams.get("source") : "all";
  const state = ["favorite", "uninterested", "unseen"].includes(searchParams.get("state")) ? searchParams.get("state") : "all";
  const limit = Math.min(200, Math.max(1, Number.parseInt(searchParams.get("limit") || "100", 10) || 100));
  const offset = Math.max(0, Number.parseInt(searchParams.get("offset") || "0", 10) || 0);
  const conditions = [];
  const values = [];
  if (query) {
    conditions.push("(n.title LIKE ? OR n.author LIKE ? OR n.external_id LIKE ? OR n.tags_json LIKE ?)");
    const needle = `%${query}%`;
    values.push(needle, needle, needle, needle);
  }
  if (source !== "all") {
    conditions.push("n.source = ?");
    values.push(source);
  }
  if (state === "favorite") conditions.push("COALESCE(a.favorite, 0) = 1");
  if (state === "uninterested") conditions.push("COALESCE(a.uninterested, 0) = 1");
  if (state === "unseen") conditions.push("COALESCE(a.favorite, 0) = 0 AND COALESCE(a.uninterested, 0) = 0 AND COALESCE(a.liked, 0) = 0 AND COALESCE(a.user_tags_json, '[]') = '[]'");
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const from = `FROM novels n LEFT JOIN user_actions a ON a.book_id = n.id ${where}`;
  const total = db.prepare(`SELECT COUNT(*) AS count ${from}`).get(...values).count;
  const rows = db.prepare(`
    SELECT n.*, COALESCE(a.favorite, 0) AS favorite,
      COALESCE(a.uninterested, 0) AS uninterested,
      COALESCE(a.liked, 0) AS liked,
      COALESCE(a.user_tags_json, '[]') AS user_tags_json
    ${from}
    ORDER BY n.fetched_at DESC, n.title COLLATE NOCASE
    LIMIT ? OFFSET ?
  `).all(...values, limit, offset);
  const stats = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN n.source = 'jjwxc' THEN 1 ELSE 0 END) AS jjwxc,
      SUM(CASE WHEN n.source = 'manual' THEN 1 ELSE 0 END) AS manual,
      SUM(CASE WHEN n.detail_fetched_at <> '' THEN 1 ELSE 0 END) AS detailed,
      SUM(CASE WHEN COALESCE(a.favorite, 0) = 1 THEN 1 ELSE 0 END) AS favorites,
      SUM(CASE WHEN COALESCE(a.uninterested, 0) = 1 THEN 1 ELSE 0 END) AS uninterested
    FROM novels n LEFT JOIN user_actions a ON a.book_id = n.id
  `).get();
  return {
    books: rows.map(rowToLibraryBook),
    total,
    limit,
    offset,
    stats: Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, Number(value || 0)])),
  };
}

function safeParseArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function cleanIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : "";
}

function publicationRange(after, before) {
  const publishedAfter = after ? cleanIsoDate(after) : "";
  const publishedBefore = before ? cleanIsoDate(before) : "";
  if (after && !publishedAfter) throw new Error("发表时间的开始日期格式无效。");
  if (before && !publishedBefore) throw new Error("发表时间的结束日期格式无效。");
  if (publishedAfter && publishedBefore && publishedAfter > publishedBefore) throw new Error("发表时间的开始日期不能晚于结束日期。");
  return { publishedAfter, publishedBefore };
}

function numericFilters(minWordCount, minFavoriteCount) {
  const parseMinimum = (value, label, maximum) => {
    if (value === undefined || value === null || value === "") return 0;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > maximum) {
      throw new Error(`${label}必须是有效的非负整数。`);
    }
    return parsed;
  };
  return {
    minWordCount: parseMinimum(minWordCount, "最低字数", 100_000_000),
    minFavoriteCount: parseMinimum(minFavoriteCount, "最低收藏数", 1_000_000_000),
  };
}

function publicationDate(value) {
  const match = typeof value === "string" ? value.match(/\d{4}-\d{2}-\d{2}/)?.[0] : "";
  return cleanIsoDate(match || "");
}

function isRelevant(row, selectedTags, filters = {}) {
  const bookTags = new Set(safeParseArray(row.tags_json));
  const filterGroups = [originalityFilters, orientationFilters, viewFilters, eraFilters, typeFilters, platformOnlyTagIds];
  const tagsMatch = filterGroups.every((group) => {
    const selectedInGroup = selectedTags.filter((tag) => group.has(tag));
    return selectedInGroup.length === 0 || selectedInGroup.some((tag) => bookTags.has(tag));
  });
  if (!tagsMatch) return false;
  if (filters.publishedAfter || filters.publishedBefore) {
    const date = publicationDate(row.published_at);
    if (!date) return false;
    if (filters.publishedAfter && date < filters.publishedAfter) return false;
    if (filters.publishedBefore && date > filters.publishedBefore) return false;
  }
  if (filters.minWordCount && Number(row.word_count || 0) < filters.minWordCount) return false;
  if (filters.minFavoriteCount) {
    if (row.favorite_count === null || row.favorite_count === undefined) return false;
    if (Number(row.favorite_count) < filters.minFavoriteCount) return false;
  }
  return true;
}

function getEligible(selectedTags, limit = 120, filters = {}) {
  const rows = db.prepare(`
    SELECT n.*
    FROM novels n
    LEFT JOIN user_actions a ON a.book_id = n.id
    WHERE COALESCE(a.favorite, 0) = 0
      AND COALESCE(a.uninterested, 0) = 0
      AND COALESCE(a.user_tags_json, '[]') = '[]'
    ORDER BY n.score DESC, n.fetched_at DESC
  `).all();
  return rows.filter((row) => isRelevant(row, selectedTags, filters)).slice(0, limit);
}

async function setJjwxcWindowState(page, windowState) {
  if (!page || page.isClosed()) return;
  let session;
  try {
    session = await page.context().newCDPSession(page);
    const { windowId } = await session.send("Browser.getWindowForTarget");
    await session.send("Browser.setWindowBounds", { windowId, bounds: { windowState } });
  } catch {
    // Window state control is best effort; page automation can continue.
  } finally {
    await session?.detach().catch(() => {});
  }
}

async function showJjwxcPage(page) {
  await setJjwxcWindowState(page, "normal");
  await page.bringToFront();
}

async function ensureJjwxcBrowser({ openLibrary = false, foreground = false } = {}) {
  if (!browserContext) {
    try {
      cdpBrowser = await chromium.connectOverCDP(`http://${HOST}:${chromeDebugPort}`, { timeout: 1800 });
    } catch {
      fs.rmSync(browserErrorPath, { force: true });
      fs.writeFileSync(browserRequestPath, JSON.stringify({
        profileDir,
        debugPort: chromeDebugPort,
        url: "https://www.jjwxc.net/bookbase.php",
        background: sourcePreferences.backgroundSync && !foreground,
        requestedAt: new Date().toISOString(),
      }), "utf8");
      for (let attempt = 0; attempt < 120 && !cdpBrowser; attempt += 1) {
        await sleep(350);
        if (fs.existsSync(browserErrorPath)) {
          const detail = fs.readFileSync(browserErrorPath, "utf8").trim();
          if (detail === "BROWSER_START_FAILED") {
            throw new Error("未能启动 Microsoft Edge 或 Google Chrome。请修复或重新安装其中一个浏览器后重试。");
          }
          throw new Error(detail || "Windows 无法启动晋江专用浏览器。");
        }
        try {
          cdpBrowser = await chromium.connectOverCDP(`http://${HOST}:${chromeDebugPort}`, { timeout: 1000 });
        } catch {
          // The dedicated browser is still starting.
        }
      }
      if (!cdpBrowser) throw new Error("浏览器启动服务没有响应，请重新双击 start-local.cmd 后再试。");
    }

    browserContext = cdpBrowser.contexts()[0];
    if (!browserContext) throw new Error("专用浏览器没有可用的浏览器会话。");
    cdpBrowser.on("disconnected", () => {
      cdpBrowser = null;
      browserContext = null;
      jjwxcPage = null;
      jjwxcDetailPage = null;
    });
  }
  if (!jjwxcPage || jjwxcPage.isClosed()) {
    jjwxcPage = browserContext.pages()[0] || await browserContext.newPage();
  }
  if (openLibrary && !jjwxcPage.url().includes("bookbase.php")) {
    await jjwxcPage.goto("https://www.jjwxc.net/bookbase.php", { waitUntil: "domcontentloaded", timeout: 45_000 });
  }
  if (foreground || !sourcePreferences.backgroundSync) await showJjwxcPage(jjwxcPage);
  return jjwxcPage;
}

function enqueueDetailWork(task) {
  const queued = detailQueue.then(task, task);
  detailQueue = queued.catch(() => {});
  return queued;
}

function buildSearchPlans(selectedTags) {
  const selectedValues = (mapping, fallback) => {
    const values = selectedTags.filter((tag) => mapping.has(tag)).map((tag) => ({ label: tag, value: mapping.get(tag) }));
    return values.length ? values : [{ label: "", value: fallback }];
  };
  const dimensions = [
    { key: "yc", values: selectedValues(originalityFilters, "0") },
    { key: "xx", values: selectedValues(orientationFilters, "0") },
    { key: "mainview", values: selectedValues(viewFilters, "0") },
    { key: "sd", values: selectedValues(eraFilters, "0") },
    { key: "lx", values: selectedValues(typeFilters, "0") },
    { key: "bq", values: selectedValues(platformOnlyTagIds, "-1") },
  ];
  let combinations = [{}];
  for (const dimension of dimensions) {
    combinations = combinations.flatMap((combination) => (
      dimension.values.map((value) => ({ ...combination, [dimension.key]: value }))
    )).slice(0, 8);
  }
  return combinations.map((selection) => {
    const params = new URLSearchParams({
      s_typeid: "1",
      version: "1",
      fw: "0",
      yc: selection.yc.value,
      xx: selection.xx.value,
      mainview: selection.mainview.value,
      sd: selection.sd.value,
      lx: selection.lx.value,
      bq: selection.bq.value,
      sortType: "0",
      isfinish: "0",
      collectiontypes: "",
      searchkeywords: "",
    });
    return {
      url: `https://www.jjwxc.net/bookbase.php?${params.toString()}`,
      verifiedTags: selection.bq.label ? [selection.bq.label] : [],
    };
  });
}

async function waitForRateLimit() {
  const queued = rateLimitQueue.then(async () => {
    const elapsed = Date.now() - lastRequestAt;
    if (elapsed < JJWXC_REQUEST_INTERVAL_MS) await sleep(JJWXC_REQUEST_INTERVAL_MS - elapsed);
    lastRequestAt = Date.now();
  });
  rateLimitQueue = queued.catch(() => {});
  return queued;
}

async function parseCurrentJjwxcPage(page) {
  return page.evaluate(() => {
    const bodyText = document.body?.innerText || "";
    const blocked = /验证码|安全验证|访问.{0,8}频繁|异常访问|请稍后再试/.test(bodyText);
    const rows = [...document.querySelectorAll("table tr")]
      .map((row) => {
        const cells = [...row.querySelectorAll("td")].map((cell) => (cell.textContent || "").trim());
        const bookLink = [...row.querySelectorAll("a")].find((link) => /onebook\.php\?novelid=\d+/.test(link.href));
        const authorLink = [...row.querySelectorAll("a")].find((link) => /oneauthor\.php\?authorid=\d+/.test(link.href));
        if (!bookLink || cells.length < 7) return null;
        const match = bookLink.href.match(/novelid=(\d+)/);
        return {
          externalId: match?.[1] || "",
          author: (authorLink?.textContent || cells[0] || "未知作者").trim(),
          title: (bookLink.textContent || cells[1] || "未命名").trim(),
          url: bookLink.href,
          category: cells[2] || "",
          status: cells[3] || "",
          wordCount: Number.parseInt((cells[4] || "0").replace(/\D/g, ""), 10) || 0,
          score: Number.parseInt((cells[5] || "0").replace(/\D/g, ""), 10) || 0,
          publishedAt: cells[6] || "",
        };
      })
      .filter(Boolean);
    return { blocked, rows, loggedIn: !/登入\s+注册/.test(bodyText.slice(0, 300)) };
  });
}

function hasStoredJjwxcDetail(row) {
  return Boolean(row?.detail_fetched_at && Number.isFinite(Date.parse(row.detail_fetched_at)));
}

function hasCompleteJjwxcDetail(row) {
  return Boolean(
    hasStoredJjwxcDetail(row)
    && String(row.description || "").trim()
    && String(row.category || "").trim()
    && String(row.status || "").trim()
    && Number(row.word_count || 0) > 0
    && String(row.article_view || "").trim(),
  );
}

function needsBackgroundDetailRefresh(row, now = Date.now()) {
  if (!row || row.source !== "jjwxc") return false;
  if (!hasCompleteJjwxcDetail(row)) return true;
  return now - Date.parse(row.detail_fetched_at) >= DETAIL_REFRESH_INTERVAL_MS;
}

async function scrapeJjwxcDetail(bookId, { force = false } = {}) {
  const existing = getNovelById.get(bookId);
  if (!existing || existing.source !== "jjwxc") throw new Error("未找到对应的晋江书目。");
  const fetchedAt = Date.parse(existing.detail_fetched_at || "");
  if (!force && Number.isFinite(fetchedAt) && Date.now() - fetchedAt < DETAIL_REFRESH_INTERVAL_MS) return existing;

  const activeRequest = detailRequests.get(bookId);
  if (activeRequest) return activeRequest;

  const request = enqueueDetailWork(async () => {
    await ensureJjwxcBrowser();
    if (!jjwxcDetailPage || jjwxcDetailPage.isClosed()) {
      jjwxcDetailPage = await browserContext.newPage();
    }
    const detailPage = jjwxcDetailPage;
      await waitForRateLimit();
      await detailPage.goto(existing.url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      const gateText = await detailPage.locator("body").innerText().catch(() => "");
      if (/验证码|安全验证|访问.{0,8}频繁|异常访问|请稍后再试/.test(gateText)) {
        await showJjwxcPage(detailPage);
        throw new Error("晋江要求安全验证，请在专用浏览器中手动完成后重试。");
      }
      await detailPage.waitForSelector("#novelintro", { timeout: 12_000 });
      await detailPage.locator("[itemprop='collectedCount']").scrollIntoViewIfNeeded().catch(() => {});
      await detailPage.waitForFunction(() => {
        const clicks = document.querySelector("#totleclick")?.textContent?.trim();
        const rank = document.querySelector("#ticketsort")?.textContent?.trim();
        const nutrition = document.querySelector("[itemprop='nutritionCount']")?.textContent?.trim();
        return Boolean(clicks && rank && nutrition !== "");
      }, undefined, { timeout: 8_000 }).catch(() => {});

      const detail = await detailPage.evaluate(() => {
        const bodyText = document.body?.innerText || "";
        const numberFrom = (selector) => {
          const text = document.querySelector(selector)?.textContent || "";
          const digits = text.replace(/\D/g, "");
          return digits ? Number.parseInt(digits, 10) : null;
        };
        const rightValue = (label) => {
          const item = [...document.querySelectorAll(".rightul li")].find((node) => (node.textContent || "").includes(label));
          return (item?.textContent || "").replace(label, "").trim();
        };
        const firstChapter = document.querySelector("tr[itemprop='chapter'] td[title*='章节首发时间']");
        const firstChapterTitle = firstChapter?.getAttribute("title") || "";
        const publishedAt = firstChapterTitle.match(/章节首发时间[：:]\s*([0-9-]+\s+[0-9:]+)/)?.[1] || "";
        const rankText = document.querySelector("#ticketsort")?.textContent || "";
        const contentTags = [...document.querySelectorAll("a[href*='bookbase.php?bq=']")]
          .map((node) => (node.textContent || "").trim())
          .filter(Boolean);
        const titleFromDocument = document.title.match(/《([^》]+)》/)?.[1] || "";
        return {
          blocked: /验证码|安全验证|访问.{0,8}频繁|异常访问|请稍后再试/.test(bodyText),
          title: document.querySelector("[itemprop='name']")?.textContent?.trim() || titleFromDocument,
          author: document.querySelector("a[href*='oneauthor.php?authorid=']")?.textContent?.trim() || "",
          category: document.querySelector("[itemprop='genre']")?.textContent?.trim() || "",
          view: rightValue("作品视角："),
          series: document.querySelector("[itemprop='series']")?.textContent?.trim() || "",
          status: document.querySelector("[itemprop='updataStatus']")?.textContent?.trim() || "",
          wordCount: numberFrom("[itemprop='wordCount']"),
          nonVAvgClicks: numberFrom("#totleclick"),
          reviewCount: numberFrom("[itemprop='reviewCount']"),
          favoriteCount: numberFrom("[itemprop='collectedCount']"),
          nutritionCount: numberFrom("[itemprop='nutritionCount']"),
          score: numberFrom("[itemprop='scoreCount']"),
          publishedAt,
          updatedAt: document.querySelector("[itemprop='dateModified']")?.getAttribute("content")?.trim() || "",
          overlordRank: Number.parseInt(rankText.match(/全站排行\s*(\d+)/)?.[1] || "", 10) || null,
          description: document.querySelector("#novelintro")?.innerText?.trim() || "",
          contentTags,
        };
      });

      if (detail.blocked) {
        await showJjwxcPage(detailPage);
        throw new Error("晋江要求安全验证，请在专用浏览器中手动完成后重试。");
      }

      const currentTags = safeParseArray(existing.tags_json);
      const mergedTags = new Set([
        ...currentTags,
        ...normalizeTags(detail.category, detail.contentTags),
        ...(detail.view ? [detail.view] : []),
      ]);
      const now = new Date().toISOString();
      updateNovelDetail.run(
        detail.title,
        detail.title,
        detail.author,
        detail.author,
        detail.category || existing.category,
        detail.status || existing.status,
        detail.wordCount ?? existing.word_count,
        detail.score ?? existing.score,
        detail.publishedAt,
        detail.publishedAt,
        detail.updatedAt || existing.updated_at,
        detail.description || existing.description,
        detail.view || existing.article_view,
        detail.series || existing.series,
        detail.nonVAvgClicks ?? existing.non_v_avg_clicks,
        detail.reviewCount ?? existing.review_count,
        detail.favoriteCount ?? existing.favorite_count,
        detail.nutritionCount ?? existing.nutrition_count,
        detail.overlordRank ?? existing.overlord_rank,
        JSON.stringify([...mergedTags]),
        now,
        bookId,
      );
      return getNovelById.get(bookId);
  });

  detailRequests.set(bookId, request);
  try {
    return await request;
  } finally {
    detailRequests.delete(bookId);
  }
}

function getBackgroundDetailSyncStatus() {
  const counts = Object.fromEntries(detailSyncCounts.all().map((row) => [row.status, Number(row.count || 0)]));
  const libraryRows = getAllJjwxcNovels.all();
  const maintenanceDue = libraryRows.filter((row) => needsBackgroundDetailRefresh(row)).length;
  return {
    running: backgroundDetailWorkerRunning,
    fetching: backgroundDetailFetchInProgress,
    paused: backgroundDetailPaused,
    activeBookId: backgroundDetailActiveBookId || null,
    pending: Number(counts.pending || 0) + Number(counts.running || 0),
    failed: Number(counts.failed || 0),
    completedSinceStart: backgroundDetailCompleted,
    failedSinceStart: backgroundDetailFailed,
    lastError: backgroundDetailLastError,
    libraryTotal: libraryRows.length,
    maintenanceDue,
    maintenanceUpToDate: Math.max(0, libraryRows.length - maintenanceDue),
  };
}

function scheduleBackgroundDetailSync(bookIds, { resume = true } = {}) {
  const uniqueIds = [...new Set(bookIds)];
  let queued = 0;
  const now = new Date().toISOString();
  for (const bookId of uniqueIds) {
    const row = getNovelById.get(bookId);
    if (!needsBackgroundDetailRefresh(row)) {
      if (row) deleteDetailSync.run(bookId);
      continue;
    }
    enqueueDetailSync.run(bookId, now, now);
    queued += 1;
  }
  if (resume && queued) {
    backgroundDetailPaused = false;
    backgroundDetailLastError = "";
  }
  if (queued && !backgroundDetailPaused) queueMicrotask(() => void runBackgroundDetailWorker());
  return queued;
}

function scheduleLibraryDetailMaintenance({ resume = true } = {}) {
  return scheduleBackgroundDetailSync(
    getAllJjwxcNovels.all().map((row) => row.id),
    { resume },
  );
}

function resumeBackgroundDetailSync() {
  backgroundDetailPaused = false;
  backgroundDetailLastError = "";
  queueMicrotask(() => void runBackgroundDetailWorker());
}

async function runBackgroundDetailWorker() {
  if (backgroundDetailWorkerRunning || backgroundDetailPaused) return;
  backgroundDetailWorkerRunning = true;
  try {
    while (!backgroundDetailPaused) {
      if (searchInProgress) {
        await sleep(350);
        continue;
      }
      const next = nextDetailSync.get();
      if (!next?.book_id) break;
      const bookId = next.book_id;
      const row = getNovelById.get(bookId);
      if (!needsBackgroundDetailRefresh(row)) {
        deleteDetailSync.run(bookId);
        continue;
      }

      backgroundDetailActiveBookId = bookId;
      backgroundDetailFetchInProgress = true;
      markDetailSyncRunning.run(new Date().toISOString(), bookId);
      try {
        await scrapeJjwxcDetail(bookId, { force: true });
        deleteDetailSync.run(bookId);
        backgroundDetailCompleted += 1;
        backgroundDetailLastError = "";
      } catch (error) {
        const message = error instanceof Error ? error.message : "详情同步失败";
        backgroundDetailFailed += 1;
        backgroundDetailLastError = message;
        if (/验证码|安全验证|登录|异常访问|访问频繁/.test(message)) {
          markDetailSyncPending.run(message, new Date().toISOString(), bookId);
          backgroundDetailPaused = true;
        } else {
          markDetailSyncFailed.run(message, new Date().toISOString(), bookId);
        }
      } finally {
        backgroundDetailFetchInProgress = false;
        backgroundDetailActiveBookId = "";
      }
    }
  } finally {
    backgroundDetailWorkerRunning = false;
  }
}

async function searchJjwxc(selectedTags, filters = {}) {
  if (searchInProgress) throw new Error("晋江搜索正在进行，请稍候");
  searchInProgress = true;
  let imported = 0;
  let detailEnriched = 0;
  const importedBookIds = [];
  try {
    const page = await ensureJjwxcBrowser();
    const plans = buildSearchPlans(selectedTags);
    for (const plan of plans) {
      await waitForRateLimit();
      await page.goto(plan.url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      const result = await parseCurrentJjwxcPage(page);
      if (result.blocked) {
        await showJjwxcPage(page);
        throw new Error("晋江要求安全验证，请在已打开的浏览器中手动完成后再次点击寻书");
      }
      const fetchedAt = new Date().toISOString();
      const planBookIds = [];
      for (const item of result.rows) {
        if (!item.externalId) continue;
        const bookId = `jjwxc:${item.externalId}`;
        upsertNovel.run(
          bookId,
          "jjwxc",
          item.externalId,
          item.title,
          item.author,
          item.url,
          item.category,
          item.status,
          item.wordCount,
          item.score,
          item.publishedAt,
          "",
          JSON.stringify(normalizeTags(item.category, plan.verifiedTags)),
          fetchedAt,
        );
        planBookIds.push(bookId);
        importedBookIds.push(bookId);
        imported += 1;
      }
      if (filters.minFavoriteCount) {
        for (const bookId of planBookIds) {
          if (detailEnriched >= 12) break;
          const row = getNovelById.get(bookId);
          if (!row) continue;
          if (filters.minWordCount && Number(row.word_count || 0) < filters.minWordCount) continue;
          if (row.detail_fetched_at) continue;
          await scrapeJjwxcDetail(bookId);
          detailEnriched += 1;
          if (getEligible(selectedTags, 20, filters).length >= 20) break;
        }
      }
      if (getEligible(selectedTags, 101, filters).length >= (filters.minFavoriteCount ? 20 : 100)) break;
      if (filters.minFavoriteCount && detailEnriched >= 12) break;
    }
    const detailSyncQueued = scheduleBackgroundDetailSync(importedBookIds);
    insertRun.run("jjwxc", JSON.stringify({ selectedTags, ...filters, detailEnriched, detailSyncQueued }), imported, "success", "", new Date().toISOString());
    return { imported, detailSyncQueued };
  } catch (error) {
    const message = error instanceof Error ? error.message : "晋江搜索失败";
    insertRun.run("jjwxc", JSON.stringify({ selectedTags, ...filters, detailEnriched }), imported, "error", message, new Date().toISOString());
    throw error;
  } finally {
    searchInProgress = false;
  }
}

function extractJjwxcNovelId(value) {
  const input = cleanLibraryText(value, 500);
  if (/^\d+$/.test(input)) return input;
  try {
    const parsed = new URL(input);
    if (parsed.hostname !== "jjwxc.net" && !parsed.hostname.endsWith(".jjwxc.net")) return "";
    return parsed.searchParams.get("novelid")?.match(/^\d+$/)?.[0] || "";
  } catch {
    return "";
  }
}

async function getNodeBookDetail(bookId) {
  const existing = getNovelById.get(bookId);
  if (!existing || existing.source !== "jjwxc") throw new Error("未找到对应的晋江书目。");
  if (hasStoredJjwxcDetail(existing)) {
    return { row: existing, source: "sqlite", updated: false };
  }
  const row = await scrapeJjwxcDetail(bookId, { force: true });
  deleteDetailSync.run(bookId);
  return { row, source: "jjwxc", updated: true };
}

async function handle(req, res) {
  const origin = req.headers.origin || "";
  if (req.method === "OPTIONS") {
    if (!allowedOrigins.has(origin)) return json(res, 403, { error: "不允许的来源" }, origin);
    res.writeHead(204, {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,X-Miwen-Local",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    });
    return res.end();
  }

  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  if (url.pathname !== "/health" && (!allowedOrigins.has(origin) || req.headers["x-miwen-local"] !== "1")) {
    return json(res, 403, { error: "本地请求校验失败" }, origin);
  }

  if (req.method === "GET" && url.pathname === "/health") {
    return json(res, 200, {
      ok: true,
      database: path.join(databaseDir, "miwen.sqlite"),
      sourceConnected: Boolean(browserContext),
      backgroundSync: sourcePreferences.backgroundSync,
      detailSync: getBackgroundDetailSyncStatus(),
      searching: searchInProgress,
    }, origin);
  }

  if (req.method === "GET" && url.pathname === "/api/library") {
    return json(res, 200, getLibraryPage(url.searchParams), origin);
  }

  if (req.method === "POST" && url.pathname === "/api/library/save") {
    const body = await readJson(req);
    const title = cleanLibraryText(body.title, 200);
    const author = cleanLibraryText(body.author, 120);
    const description = cleanLibraryText(body.description, 20_000);
    const category = cleanLibraryText(body.category, 300);
    const status = cleanLibraryText(body.status, 80);
    const tags = parseLibraryTags(body.tags);
    if (!title || !author) return json(res, 400, { error: "书名和作者不能为空。" }, origin);
    let bookUrl;
    try {
      bookUrl = validateBookUrl(cleanLibraryText(body.url, 1000));
    } catch (error) {
      return json(res, 400, { error: error.message }, origin);
    }
    const now = new Date().toISOString();
    const requestedId = cleanLibraryText(body.id, 200);
    if (requestedId) {
      const existing = getNovelById.get(requestedId);
      if (!existing) return json(res, 404, { error: "要编辑的书目不存在，可能已被删除。" }, origin);
      updateLibraryNovel.run(
        title,
        author,
        bookUrl,
        category,
        status,
        cleanNonNegativeInteger(body.wordCount),
        description,
        JSON.stringify(tags),
        now,
        requestedId,
      );
      return json(res, 200, { book: rowToLibraryBook({ ...getNovelById.get(requestedId), favorite: 0, uninterested: 0, liked: 0, user_tags_json: "[]" }) }, origin);
    }
    const externalId = randomUUID();
    const id = `manual:${externalId}`;
    upsertNovel.run(
      id,
      "manual",
      externalId,
      title,
      author,
      bookUrl,
      category,
      status,
      cleanNonNegativeInteger(body.wordCount),
      0,
      "",
      description,
      JSON.stringify(tags),
      now,
    );
    return json(res, 201, { book: rowToLibraryBook({ ...getNovelById.get(id), favorite: 0, uninterested: 0, liked: 0, user_tags_json: "[]" }) }, origin);
  }

  if (req.method === "POST" && url.pathname === "/api/library/import") {
    const body = await readJson(req);
    const novelId = extractJjwxcNovelId(body.value);
    if (!novelId) return json(res, 400, { error: "请输入有效的晋江作品链接或纯数字作品编号。" }, origin);
    const id = `jjwxc:${novelId}`;
    if (!getNovelById.get(id)) {
      upsertNovel.run(
        id,
        "jjwxc",
        novelId,
        `晋江作品 ${novelId}`,
        "待同步",
        `https://www.jjwxc.net/onebook.php?novelid=${novelId}`,
        "",
        "",
        0,
        0,
        "",
        "",
        "[]",
        new Date().toISOString(),
      );
    }
    const row = await scrapeJjwxcDetail(id, { force: true });
    return json(res, 200, { book: rowToLibraryBook({ ...row, favorite: 0, uninterested: 0, liked: 0, user_tags_json: "[]" }) }, origin);
  }

  if (req.method === "POST" && url.pathname === "/api/library/refresh") {
    const body = await readJson(req);
    const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [body.id])
      .filter((id) => typeof id === "string" && id.startsWith("jjwxc:")))].slice(0, 10);
    if (!ids.length) return json(res, 400, { error: "请选择要更新的晋江书目。" }, origin);
    const refreshed = [];
    const errors = [];
    for (const id of ids) {
      try {
        const row = await scrapeJjwxcDetail(id, { force: true });
        refreshed.push(rowToBook(row));
      } catch (error) {
        errors.push({ id, message: error instanceof Error ? error.message : "更新失败" });
      }
    }
    const status = refreshed.length ? 200 : 502;
    return json(res, status, { refreshed, errors }, origin);
  }

  if (req.method === "POST" && url.pathname === "/api/library/delete") {
    const body = await readJson(req);
    const id = cleanLibraryText(body.id, 200);
    if (!id || body.confirm !== true) return json(res, 400, { error: "删除请求缺少确认。" }, origin);
    const existing = getNovelById.get(id);
    if (!existing) return json(res, 404, { error: "书目不存在，可能已被删除。" }, origin);
    db.exec("BEGIN IMMEDIATE");
    try {
      deleteNovelAction.run(id);
      deleteDetailSync.run(id);
      deleteNovel.run(id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return json(res, 200, { ok: true, deleted: { id, title: existing.title } }, origin);
  }

  if (req.method === "GET" && url.pathname === "/api/catalog") {
    const selectedTags = url.searchParams.getAll("tag");
    let filters;
    try {
      filters = {
        ...publicationRange(url.searchParams.get("publishedAfter"), url.searchParams.get("publishedBefore")),
        ...numericFilters(url.searchParams.get("minWordCount"), url.searchParams.get("minFavoriteCount")),
      };
    } catch (error) {
      return json(res, 400, { error: error.message }, origin);
    }
    const rows = getEligible(selectedTags, 120, filters);
    return json(res, 200, { books: rows.map(rowToBook), eligibleCount: rows.length }, origin);
  }

  if (req.method === "POST" && url.pathname === "/api/search") {
    const body = await readJson(req);
    const selectedTags = Array.isArray(body.selectedTags) ? body.selectedTags.filter((tag) => typeof tag === "string") : [];
    let filters;
    try {
      filters = {
        ...publicationRange(body.publishedAfter, body.publishedBefore),
        ...numericFilters(body.minWordCount, body.minFavoriteCount),
      };
    } catch (error) {
      return json(res, 400, { error: error.message }, origin);
    }
    const before = getEligible(selectedTags, 121, filters);
    let imported = 0;
    let detailSyncQueued = 0;
    let source = "local";
    if (before.length <= 50) {
      source = "jjwxc";
      const searchResult = await searchJjwxc(selectedTags, filters);
      imported = searchResult.imported;
      detailSyncQueued = searchResult.detailSyncQueued;
    }
    const after = getEligible(selectedTags, 120, filters);
    return json(res, 200, {
      books: after.map(rowToBook),
      eligibleCount: after.length,
      source,
      imported,
      detailSyncQueued,
      detailSync: getBackgroundDetailSyncStatus(),
      threshold: 50,
      filters,
    }, origin);
  }

  if (req.method === "GET" && url.pathname === "/api/book/detail") {
    const bookId = url.searchParams.get("bookId");
    if (!bookId) return json(res, 400, { error: "缺少书目编号。" }, origin);
    const detail = await getNodeBookDetail(bookId);
    return json(res, 200, {
      book: rowToBook(detail.row),
      source: detail.source,
      updated: detail.updated,
    }, origin);
  }

  if (req.method === "POST" && url.pathname === "/api/book/detail") {
    const body = await readJson(req);
    if (typeof body.bookId !== "string" || !body.bookId) return json(res, 400, { error: "缺少书目编号。" }, origin);
    const detail = await getNodeBookDetail(body.bookId);
    return json(res, 200, {
      book: rowToBook(detail.row),
      source: detail.source,
      updated: detail.updated,
    }, origin);
  }

  if (req.method === "POST" && url.pathname === "/api/action") {
    const body = await readJson(req);
    if (typeof body.bookId !== "string" || !body.bookId) return json(res, 400, { error: "缺少书目编号" }, origin);
    const existing = db.prepare("SELECT * FROM user_actions WHERE book_id = ?").get(body.bookId);
    const userTags = Array.isArray(body.userTags) ? parseLibraryTags(body.userTags) : safeParseArray(existing?.user_tags_json);
    upsertAction.run(
      body.bookId,
      body.favorite === undefined ? Number(existing?.favorite || 0) : Number(Boolean(body.favorite)),
      body.uninterested === undefined ? Number(existing?.uninterested || 0) : Number(Boolean(body.uninterested)),
      body.liked === undefined ? Number(existing?.liked || 0) : Number(Boolean(body.liked)),
      JSON.stringify(userTags),
      new Date().toISOString(),
    );
    return json(res, 200, { ok: true }, origin);
  }

  if (req.method === "GET" && url.pathname === "/api/source/jjwxc/preferences") {
    return json(res, 200, sourcePreferences, origin);
  }

  if (req.method === "GET" && url.pathname === "/api/source/jjwxc/detail-sync") {
    return json(res, 200, getBackgroundDetailSyncStatus(), origin);
  }

  if (req.method === "POST" && url.pathname === "/api/source/jjwxc/preferences") {
    const body = await readJson(req);
    if (typeof body.backgroundSync !== "boolean") {
      return json(res, 400, { error: "后台同步设置必须是布尔值。" }, origin);
    }
    sourcePreferences = { backgroundSync: body.backgroundSync };
    saveSourcePreferences();
    const activePage = jjwxcDetailPage && !jjwxcDetailPage.isClosed() ? jjwxcDetailPage : jjwxcPage;
    if (sourcePreferences.backgroundSync && activePage && !activePage.isClosed()) {
      await setJjwxcWindowState(activePage, "minimized");
    }
    return json(res, 200, sourcePreferences, origin);
  }

  if (req.method === "POST" && url.pathname === "/api/source/jjwxc/connect") {
    const page = await ensureJjwxcBrowser({ openLibrary: true, foreground: true });
    const state = await parseCurrentJjwxcPage(page);
    if (!state.blocked) resumeBackgroundDetailSync();
    return json(res, 200, {
      connected: true,
      loggedIn: state.loggedIn,
      message: state.loggedIn ? "晋江浏览器已连接" : "晋江浏览器已打开；如网站要求登录，请在浏览器中完成",
    }, origin);
  }

  return json(res, 404, { error: "未找到本地接口" }, origin);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    const origin = req.headers.origin || "";
    json(res, 500, { error: error instanceof Error ? error.message : "本地服务发生错误" }, origin);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[Miwen Data] http://${HOST}:${PORT}`);
  console.log(`[Miwen Data] ${path.join(databaseDir, "miwen.sqlite")}`);
  setTimeout(() => {
    const queued = scheduleLibraryDetailMaintenance();
    if (!queued) resumeBackgroundDetailSync();
    console.log(`[Miwen Data] Detail maintenance queued: ${queued}`);
  }, 800);
  detailMaintenanceTimer = setInterval(() => {
    scheduleLibraryDetailMaintenance({ resume: false });
  }, DETAIL_MAINTENANCE_SCAN_INTERVAL_MS);
  detailMaintenanceTimer.unref?.();
});

async function shutdown() {
  if (detailMaintenanceTimer) clearInterval(detailMaintenanceTimer);
  server.close();
  db.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
