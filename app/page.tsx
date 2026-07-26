"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { NovelNetwork } from "./NovelNetwork";
import {
  coreTagGroups,
  coreTagNames,
  DEFAULT_PINNED_TAGS,
  DEFAULT_VISIBLE_CORE_TAGS,
  FAVORITE_COUNT_FILTER_TAGS,
  platformTags,
  readCustomTimeTags,
  readPinnedTags,
  readVisibleCoreTags,
  resolveTimeTagRange,
  TIME_PRESET_TAGS,
  WORD_COUNT_FILTER_TAGS,
  type CoreTagVisibility,
  type TimeTag,
} from "@/lib/tagCatalog";

export type Book = {
  id: string;
  title: string;
  author: string;
  source: string;
  sourceTone: string;
  meta: string;
  status: string;
  baseMatch: number;
  tags: string[];
  description: string;
  reason: string;
  cover: string;
  mark: string;
  url: string;
  details?: BookDetails;
};

export type BookDetails = {
  category: string;
  view: string;
  series: string;
  status: string;
  wordCount: number;
  nonVAvgClicks: number | null;
  reviewCount: number | null;
  favoriteCount: number | null;
  nutritionCount: number | null;
  score: number;
  publishedAt: string;
  updatedAt: string;
  overlordRank: number | null;
  fetchedAt: string;
};

type LibraryNetworkBook = Book & {
  favorite: boolean;
  uninterested: boolean;
  liked: boolean;
  userTags: string[];
};

type BookRef = { id: string; title: string };
type Message = { role: "assistant" | "user"; content: string; bookRefs?: BookRef[] };
type Feedback = "up" | "down";
type FocusTarget = { id: string; requestId: number };
type DetailSyncStatus = {
  running: boolean;
  fetching: boolean;
  paused: boolean;
  pending: number;
  failed: number;
  activeBookId: string | null;
  lastError: string;
  libraryTotal: number;
  maintenanceDue: number;
  maintenanceUpToDate: number;
};

const demoBooks: Book[] = [
  {
    id: "echoes",
    title: "荒原回响",
    author: "栖川",
    source: "晋江文学城",
    sourceTone: "jj",
    meta: "42.8 万字",
    status: "已完结",
    baseMatch: 91,
    tags: ["无CP", "女主", "奇幻", "大冒险", "剧情"],
    description:
      "灾变后的大陆只剩会移动的城邦。失去记忆的测绘师祝遥带着一台旧式广播，沿荒原寻找反复出现的神秘回声，也逐渐拼回世界崩塌前的真相。",
    reason: "女主主动推进主线，世界探索占比高，感情线克制；与你收藏的“废土探索 + 线索回收”模式高度一致。",
    cover: "cover-forest",
    mark: "荒",
    url: "https://www.jjwxc.net/",
  },
  {
    id: "star-salvager",
    title: "星海拾荒人",
    author: "迟暮海",
    source: "起点女生网",
    sourceTone: "qd",
    meta: "78.3 万字",
    status: "连载中",
    baseMatch: 88,
    tags: ["无CP", "女主", "科幻", "大冒险", "星际", "成长"],
    description:
      "边缘星长大的维修师意外捡到一艘沉睡百年的勘探舰。从废弃空间站到无人星云，她靠拆解旧文明遗物，一步步接近被掩埋的航路。",
    reason: "“技能型女主 + 星际远航”命中最近三次搜索；节奏偏升级流，适合你想要更强冒险感的时候。",
    cover: "cover-space",
    mark: "星",
    url: "https://www.qidian.com/",
  },
  {
    id: "deep-space-garden",
    title: "她在深空造花园",
    author: "阿池",
    source: "番茄小说",
    sourceTone: "fq",
    meta: "56.1 万字",
    status: "已完结",
    baseMatch: 85,
    tags: ["百合", "女主", "科幻", "大冒险", "星际", "轻松"],
    description:
      "生态学家黎穗被派往没有春天的殖民星，与冷面领航员一起修复失控的生物穹顶。两人在每一颗荒芜星球上，留下一座短暂盛放的花园。",
    reason: "双女主关系自然、主线仍以星球探索为核心；整体更温柔，适合作为高压剧情后的换口味选择。",
    cover: "cover-garden",
    mark: "花",
    url: "https://fanqienovel.com/",
  },
  {
    id: "mist-city",
    title: "雾城异闻录",
    author: "眠灯",
    source: "晋江文学城",
    sourceTone: "jj",
    meta: "35.6 万字",
    status: "已完结",
    baseMatch: 82,
    tags: ["无CP", "女主", "奇幻", "大冒险", "克苏鲁", "规则怪谈"],
    description:
      "夜班邮差每天把无法投递的信送进浓雾。第七封信把她引向城市不存在的十三层，也让她发现每一位收件人都与自己的过去有关。",
    reason: "女性单视角与规则怪谈很匹配，但开篇铺垫偏慢；Agent 因你曾跳过两本慢热作品而略微降低排序。",
    cover: "cover-mist",
    mark: "雾",
    url: "https://www.jjwxc.net/",
  },
];

const initialTags = ["无CP", "女主", "科幻", "大冒险"];
const platformOnlyTagNames = new Set(
  platformTags.map((tag) => tag.name).filter((tag) => !coreTagNames.has(tag)),
);

const localDataUrl = "http://127.0.0.1:41766";

async function localDataRequest(path: string, init?: RequestInit) {
  const response = await fetch(`${localDataUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Miwen-Local": "1",
      ...init?.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "本地书库暂时不可用");
  return data;
}

async function loadFullLocalLibrary() {
  const books: LibraryNetworkBook[] = [];
  let offset = 0;
  while (true) {
    const data = await localDataRequest(`/api/library?limit=200&offset=${offset}`);
    const page = Array.isArray(data.books) ? data.books as LibraryNetworkBook[] : [];
    books.push(...page);
    if (!page.length || books.length >= Number(data.total || 0)) break;
    offset += page.length;
  }
  return books;
}

const defaultConfig = {
  provider: "local",
  model: "本地偏好分析器",
  endpoint: "",
  apiKey: "",
  depth: "balanced",
  rememberChats: true,
  rememberActions: true,
  rememberDislikes: true,
};

function Spark({ small = false }: { small?: boolean }) {
  return <span className={small ? "spark small" : "spark"} aria-hidden="true">✦</span>;
}

function scoreFor(book: Book, selected: Set<string>, feedback?: Feedback, favorite?: boolean) {
  const overlaps = book.tags.filter((tag) => selected.has(tag)).length;
  const missing = [...selected].filter((tag) => !book.tags.includes(tag)).length;
  return Math.min(99, Math.max(58, book.baseMatch + overlaps * 2 - missing * 2 + (feedback === "up" ? 4 : 0) - (feedback === "down" ? 16 : 0) + (favorite ? 2 : 0)));
}

function chineseNumber(value: string) {
  if (/^\d+$/.test(value)) return Number.parseInt(value, 10);
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (value === "十") return 10;
  if (value.startsWith("十")) return 10 + (digits[value[1]] || 0);
  if (value.endsWith("十")) return (digits[value[0]] || 0) * 10;
  if (value.includes("十")) {
    const [tens, ones] = value.split("十");
    return (digits[tens] || 0) * 10 + (digits[ones] || 0);
  }
  return digits[value] || 0;
}

function detectRelativeTimeTag(query: string): TimeTag | undefined {
  const match = query.match(/(?:最近|近)\s*([一二两三四五六七八九十\d]+)\s*(年|个?月)/);
  if (!match) return undefined;
  const count = chineseNumber(match[1]);
  if (!count || count > 50) return undefined;
  const isYear = match[2] === "年";
  const days = count * (isYear ? 365 : 30);
  return {
    id: `agent-relative-${days}-days`,
    label: `最近${match[1]}${isYear ? "年" : "个月"}`,
    mode: "relative",
    days,
  };
}

function cleanAgentText(value: string) {
  return value
    .replace(/```(?:json)?/gi, "")
    .replace(/\*\*/g, "")
    .replace(/^\s*#{1,4}\s*/gm, "")
    .trim();
}

function MessageContent({ message, onBookClick }: { message: Message; onBookClick: (id: string) => void }) {
  if (!message.bookRefs?.length) return <>{message.content}</>;
  const refs = [...message.bookRefs].sort((a, b) => b.title.length - a.title.length);
  const parts: React.ReactNode[] = [];
  let remaining = message.content;
  let key = 0;
  while (remaining) {
    let nextRef: BookRef | undefined;
    let nextIndex = remaining.length;
    for (const ref of refs) {
      const index = remaining.indexOf(ref.title);
      if (index >= 0 && index < nextIndex) {
        nextIndex = index;
        nextRef = ref;
      }
    }
    if (!nextRef) {
      parts.push(<span key={`text-${key++}`}>{remaining}</span>);
      break;
    }
    if (nextIndex > 0) parts.push(<span key={`text-${key++}`}>{remaining.slice(0, nextIndex)}</span>);
    parts.push(<button className="chat-book-link" type="button" key={`book-${nextRef.id}-${key++}`} onClick={() => onBookClick(nextRef.id)}>{nextRef.title}</button>);
    remaining = remaining.slice(nextIndex + nextRef.title.length);
  }
  return <>{parts}</>;
}

function passesActiveNumericFilters(book: Book, minWordCount = 0, minFavoriteCount = 0) {
  if (minWordCount) {
    const wordCount = Number(book.details?.wordCount);
    if (!Number.isFinite(wordCount) || wordCount < minWordCount) return false;
  }
  if (minFavoriteCount) {
    const favoriteCount = Number(book.details?.favoriteCount);
    if (!Number.isFinite(favoriteCount) || favoriteCount < minFavoriteCount) return false;
  }
  return true;
}

function passesActiveTagFilters(book: Book, selectedTags: Set<string>) {
  const bookTags = new Set(book.tags);
  for (const group of coreTagGroups) {
    const selectedInGroup = group.tags.filter((tag) => tag !== "不限" && selectedTags.has(tag));
    if (selectedInGroup.length && !selectedInGroup.some((tag) => bookTags.has(tag))) return false;
  }
  const selectedPlatformTags = [...selectedTags].filter((tag) => platformOnlyTagNames.has(tag));
  return !selectedPlatformTags.length || selectedPlatformTags.some((tag) => bookTags.has(tag));
}

function passesActivePublicationFilter(
  book: Book,
  range: { publishedAfter: string; publishedBefore: string } | null,
) {
  if (!range) return true;
  const publishedDate = book.details?.publishedAt?.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (!publishedDate) return false;
  return publishedDate >= range.publishedAfter && publishedDate <= range.publishedBefore;
}

export default function Home() {
  const [catalogBooks, setCatalogBooks] = useState<Book[]>(demoBooks);
  const [networkLibraryBooks, setNetworkLibraryBooks] = useState<LibraryNetworkBook[]>(
    demoBooks.map((book) => ({ ...book, favorite: false, uninterested: false, liked: false, userTags: [] })),
  );
  const [catalogInfo, setCatalogInfo] = useState({ eligibleCount: demoBooks.length, source: "demo", imported: 0 });
  const [sourceConnecting, setSourceConnecting] = useState(false);
  const [backgroundSync, setBackgroundSync] = useState(true);
  const [sourcePreferenceSaving, setSourcePreferenceSaving] = useState(false);
  const [detailsLoadingId, setDetailsLoadingId] = useState<string | null>(null);
  const [detailSyncStatus, setDetailSyncStatus] = useState<DetailSyncStatus | null>(null);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set(initialTags));
  const [pinnedTags, setPinnedTags] = useState<string[]>(DEFAULT_PINNED_TAGS);
  const [visibleCoreTags, setVisibleCoreTags] = useState<CoreTagVisibility>(DEFAULT_VISIBLE_CORE_TAGS);
  const [customTimeTags, setCustomTimeTags] = useState<TimeTag[]>([]);
  const [agentTimeTag, setAgentTimeTag] = useState<TimeTag | null>(null);
  const [selectedTimeTagId, setSelectedTimeTagId] = useState<string | null>(null);
  const [selectedWordCountId, setSelectedWordCountId] = useState<string | null>(null);
  const [selectedFavoriteCountId, setSelectedFavoriteCountId] = useState<string | null>(null);
  const [tagBatch, setTagBatch] = useState(0);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [customTags, setCustomTags] = useState<Record<string, string[]>>({});
  const [activeTagger, setActiveTagger] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");
  const [searching, setSearching] = useState(false);
  const [resultLimit, setResultLimit] = useState(3);
  const [sort, setSort] = useState("match");
  const [viewMode, setViewMode] = useState<"list" | "network">("network");
  const [agentCollapsed, setAgentCollapsed] = useState(false);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [archivedRecommendations, setArchivedRecommendations] = useState<Record<string, "favorite" | "uninterested">>({});
  const [toast, setToast] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [agentInput, setAgentInput] = useState("");
  const [agentThinking, setAgentThinking] = useState(false);
  const [config, setConfig] = useState(defaultConfig);
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content: "我把这次的重点理解为：女性视角、弱感情线、陌生世界探索。你想让节奏更紧一点，还是更看重世界观？",
    },
  ]);
  const chatEnd = useRef<HTMLDivElement>(null);
  const focusRequestCounter = useRef(0);

  const refreshNetworkLibrary = useCallback(async () => {
    try {
      const books = await loadFullLocalLibrary();
      setNetworkLibraryBooks(books);
      setFavorites((current) => new Set([
        ...current,
        ...books.filter((book) => book.favorite).map((book) => book.id),
      ]));
      setFeedback((current) => {
        const next = { ...current };
        books.forEach((book) => {
          if (book.uninterested) next[book.id] = "down";
          else if (book.liked && !next[book.id]) next[book.id] = "up";
        });
        return next;
      });
      setCustomTags((current) => {
        const next = { ...current };
        books.forEach((book) => {
          if (book.userTags.length) next[book.id] = Array.from(new Set([...(next[book.id] ?? []), ...book.userTags]));
        });
        return next;
      });
    } catch {
      // Keep the demo sphere available when the local data service is not running.
    }
  }, []);

  useEffect(() => {
    try {
      const savedFavs = localStorage.getItem("miwen-favorites");
      const savedFeedback = localStorage.getItem("miwen-feedback");
      const savedTags = localStorage.getItem("miwen-custom-tags");
      const savedArchived = localStorage.getItem("miwen-archived-recommendations");
      const savedView = localStorage.getItem("miwen-result-view");
      const savedAgentCollapsed = localStorage.getItem("miwen-agent-panel-collapsed");
      const savedConfig = sessionStorage.getItem("miwen-agent-config");
      setPinnedTags(readPinnedTags());
      const visibleCore = readVisibleCoreTags();
      setVisibleCoreTags(visibleCore);
      setSelectedTags((current) => new Set([...current].filter((tag) => (
        !coreTagNames.has(tag) || Object.values(visibleCore).some((tags) => tags.includes(tag))
      ))));
      setCustomTimeTags(readCustomTimeTags());
      const parsedFavs: string[] = savedFavs ? JSON.parse(savedFavs) : [];
      const parsedFeedback: Record<string, Feedback> = savedFeedback ? JSON.parse(savedFeedback) : {};
      const parsedTags: Record<string, string[]> = savedTags ? JSON.parse(savedTags) : {};
      const parsedArchived: Record<string, "favorite" | "uninterested"> = savedArchived ? JSON.parse(savedArchived) : {};
      if (savedFavs) setFavorites(new Set(parsedFavs));
      if (savedFeedback) setFeedback(parsedFeedback);
      if (savedTags) setCustomTags(parsedTags);
      if (savedArchived) setArchivedRecommendations(parsedArchived);
      if (savedView === "list" || savedView === "network") setViewMode(savedView);
      if (savedAgentCollapsed === "true") setAgentCollapsed(true);
      if (savedConfig) setConfig({ ...defaultConfig, ...JSON.parse(savedConfig), apiKey: "" });
      const knownIds = new Set([...parsedFavs, ...Object.keys(parsedFeedback), ...Object.keys(parsedTags), ...Object.keys(parsedArchived)]);
      knownIds.forEach((bookId) => {
        localDataRequest("/api/action", {
          method: "POST",
          body: JSON.stringify({
            bookId,
            favorite: parsedFavs.includes(bookId) || parsedArchived[bookId] === "favorite",
            uninterested: parsedFeedback[bookId] === "down" || parsedArchived[bookId] === "uninterested",
            liked: parsedFeedback[bookId] === "up",
            userTags: parsedTags[bookId] ?? [],
          }),
        }).catch(() => {});
      });
    } catch {
      // Keep the app usable when storage is unavailable.
    }
  }, []);

  useEffect(() => {
    refreshNetworkLibrary();
  }, [refreshNetworkLibrary]);

  useEffect(() => {
    const params = new URLSearchParams();
    const visibleCore = readVisibleCoreTags();
    initialTags
      .filter((tag) => !coreTagNames.has(tag) || Object.values(visibleCore).some((tags) => tags.includes(tag)))
      .forEach((tag) => params.append("tag", tag));
    localDataRequest(`/api/catalog?${params.toString()}`)
      .then((data) => {
        if (Array.isArray(data.books) && data.books.length) {
          setCatalogBooks(data.books);
          setCatalogInfo({ eligibleCount: data.eligibleCount ?? data.books.length, source: "local", imported: 0 });
        }
      })
      .catch(() => {
        // The launcher normally starts the data service; keep demo books as a safe fallback.
      });
  }, []);

  useEffect(() => {
    localDataRequest("/api/source/jjwxc/preferences")
      .then((data) => {
        if (typeof data.backgroundSync === "boolean") setBackgroundSync(data.backgroundSync);
      })
      .catch(() => {
        // Keep background mode enabled by default until the local service is available.
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function refreshDetailSyncStatus() {
      try {
        const data = await localDataRequest("/api/source/jjwxc/detail-sync");
        if (!cancelled) setDetailSyncStatus(data as DetailSyncStatus);
      } catch {
        if (!cancelled) setDetailSyncStatus(null);
      }
    }
    void refreshDetailSyncStatus();
    const timer = window.setInterval(refreshDetailSyncStatus, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem("miwen-favorites", JSON.stringify([...favorites]));
    localStorage.setItem("miwen-feedback", JSON.stringify(feedback));
    localStorage.setItem("miwen-custom-tags", JSON.stringify(customTags));
  }, [favorites, feedback, customTags]);

  useEffect(() => {
    localStorage.setItem("miwen-archived-recommendations", JSON.stringify(archivedRecommendations));
    localStorage.setItem("miwen-result-view", viewMode);
  }, [archivedRecommendations, viewMode]);

  useEffect(() => {
    localStorage.setItem("miwen-agent-panel-collapsed", String(agentCollapsed));
  }, [agentCollapsed]);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, agentThinking]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const timeTags = useMemo(() => {
    const tags = [...TIME_PRESET_TAGS, ...customTimeTags];
    if (agentTimeTag && !tags.some((tag) => tag.id === agentTimeTag.id)) tags.push(agentTimeTag);
    return tags;
  }, [agentTimeTag, customTimeTags]);
  const selectedTimeTag = useMemo(
    () => timeTags.find((tag) => tag.id === selectedTimeTagId),
    [selectedTimeTagId, timeTags],
  );
  const selectedTimeRange = useMemo(() => resolveTimeTagRange(selectedTimeTag), [selectedTimeTag]);
  const selectedWordCount = useMemo(
    () => WORD_COUNT_FILTER_TAGS.find((tag) => tag.id === selectedWordCountId),
    [selectedWordCountId],
  );
  const selectedFavoriteCount = useMemo(
    () => FAVORITE_COUNT_FILTER_TAGS.find((tag) => tag.id === selectedFavoriteCountId),
    [selectedFavoriteCountId],
  );

  const rankedBooks = useMemo(() => {
    const copy = catalogBooks
      .filter((book) => !archivedRecommendations[book.id])
      .filter((book) => passesActiveTagFilters(book, selectedTags))
      .filter((book) => passesActivePublicationFilter(book, selectedTimeRange))
      .filter((book) => passesActiveNumericFilters(
        book,
        selectedWordCount?.value,
        selectedFavoriteCount?.value,
      ))
      .map((book) => ({
        ...book,
        match: scoreFor(book, selectedTags, feedback[book.id], favorites.has(book.id)),
      }));
    if (sort === "match") copy.sort((a, b) => b.match - a.match);
    if (sort === "length") copy.sort((a, b) => Number.parseFloat(a.meta) - Number.parseFloat(b.meta));
    return copy;
  }, [
    catalogBooks,
    selectedTags,
    feedback,
    favorites,
    archivedRecommendations,
    selectedTimeRange,
    selectedWordCount,
    selectedFavoriteCount,
    sort,
  ]);

  const networkBooks = useMemo(
    () => networkLibraryBooks
      .filter((book) => {
        const archived = Boolean(archivedRecommendations[book.id])
          || favorites.has(book.id)
          || feedback[book.id] === "down";
        return archived || (
          passesActiveTagFilters(book, selectedTags)
          && passesActivePublicationFilter(book, selectedTimeRange)
          && passesActiveNumericFilters(
            book,
            selectedWordCount?.value,
            selectedFavoriteCount?.value,
          )
        );
      })
      .map((book) => ({
        ...book,
        match: scoreFor(book, selectedTags, feedback[book.id], favorites.has(book.id)),
      })),
    [
      networkLibraryBooks,
      selectedTags,
      feedback,
      favorites,
      archivedRecommendations,
      selectedTimeRange,
      selectedWordCount,
      selectedFavoriteCount,
    ],
  );

  const networkArchiveState = useMemo(() => {
    const state: Record<string, "favorite" | "uninterested"> = { ...archivedRecommendations };
    favorites.forEach((id) => {
      if (!state[id]) state[id] = "favorite";
    });
    Object.entries(feedback).forEach(([id, value]) => {
      if (value === "down" && !state[id]) state[id] = "uninterested";
    });
    return state;
  }, [archivedRecommendations, favorites, feedback]);

  const profileTags = useMemo(() => {
    const learned = Object.values(customTags).flat();
    return Array.from(new Set(["女性成长", "世界探索", "弱感情线", ...learned])).slice(0, 6);
  }, [customTags]);

  const inspirationTags = useMemo(() => {
    const candidates = platformTags.map((tag) => tag.name).filter((tag) => !pinnedTags.includes(tag) && !coreTagNames.has(tag));
    const pageSize = 12;
    const start = (tagBatch * pageSize) % Math.max(candidates.length, 1);
    return [...candidates.slice(start, start + pageSize), ...candidates.slice(0, Math.max(0, start + pageSize - candidates.length))];
  }, [pinnedTags, tagBatch]);

  const visibleCoreTagGroups = useMemo(() => (
    coreTagGroups
      .map((group) => ({
        ...group,
        tags: ["不限", ...group.tags.filter((tag) => tag !== "不限" && visibleCoreTags[group.key].includes(tag))],
      }))
      .filter((group) => group.tags.length > 1)
  ), [visibleCoreTags]);
  function toggleTag(tag: string, groupTags?: string[]) {
    setSelectedTags((current) => {
      const next = new Set(current);
      if (tag === "不限" && groupTags) {
        groupTags.filter((item) => item !== "不限").forEach((item) => next.delete(item));
        return next;
      }
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }

  async function runSearch() {
    setSearching(true);
    setResultLimit(12);
    try {
      const data = await localDataRequest("/api/search", {
        method: "POST",
        body: JSON.stringify({
          selectedTags: [...selectedTags],
          publishedAfter: selectedTimeRange?.publishedAfter,
          publishedBefore: selectedTimeRange?.publishedBefore,
          minWordCount: selectedWordCount?.value,
          minFavoriteCount: selectedFavoriteCount?.value,
        }),
      });
      if (Array.isArray(data.books)) setCatalogBooks(data.books);
      setCatalogInfo({
        eligibleCount: data.eligibleCount ?? data.books?.length ?? 0,
        source: data.source ?? "local",
        imported: data.imported ?? 0,
      });
      const queuedDetails = Number(data.detailSyncQueued || 0);
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: data.source === "jjwxc"
            ? `本地符合条件且未操作的候选不足 50 本，我已从晋江作品库补充 ${data.imported ?? 0} 条书目线索。当前有 ${data.eligibleCount ?? 0} 本可继续评估${queuedDetails ? `；${queuedDetails} 本尚无详情的书已进入后台同步队列` : ""}。`
            : `本地已有 ${data.eligibleCount ?? 0} 本符合条件且未操作的候选，本轮不访问外部网站。`,
        },
      ]);
      setToast(data.source === "jjwxc"
        ? `晋江已补充 ${data.imported ?? 0} 条书目${queuedDetails ? `，后台同步 ${queuedDetails} 本详情` : ""}`
        : "已从本地书库完成筛选");
      void refreshNetworkLibrary();
    } catch (error) {
      const message = error instanceof Error ? error.message : "搜索失败";
      setToast(message);
      setMessages((current) => [...current, { role: "assistant", content: message }]);
    } finally {
      setSearching(false);
    }
  }

  async function loadBookDetails(bookId: string) {
    if (!bookId.startsWith("jjwxc:") || detailsLoadingId === bookId) return;
    setDetailsLoadingId(bookId);
    try {
      const data = await localDataRequest(`/api/book/detail?bookId=${encodeURIComponent(bookId)}`);
      if (data.book) {
        setCatalogBooks((current) => current.map((book) => book.id === bookId ? data.book : book));
        setNetworkLibraryBooks((current) => current.map((book) => book.id === bookId ? {
          ...book,
          ...data.book,
          favorite: book.favorite,
          uninterested: book.uninterested,
          liked: book.liked,
          userTags: book.userTags,
        } : book));
      }
    } catch (error) {
      setToast(error instanceof Error ? error.message : "暂时无法读取晋江详情");
    } finally {
      setDetailsLoadingId(null);
    }
  }

  function syncBookAction(bookId: string, patch: Record<string, unknown>) {
    localDataRequest("/api/action", {
      method: "POST",
      body: JSON.stringify({ bookId, ...patch }),
    }).catch(() => setToast("选择已保存在页面中，但本地书库同步失败"));
  }

  async function connectJjwxc() {
    setSourceConnecting(true);
    try {
      const data = await localDataRequest("/api/source/jjwxc/connect", { method: "POST", body: "{}" });
      setToast(data.message || "晋江浏览器已打开");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "无法打开晋江浏览器");
    } finally {
      setSourceConnecting(false);
    }
  }

  async function updateBackgroundSync(enabled: boolean) {
    const previous = backgroundSync;
    setBackgroundSync(enabled);
    setSourcePreferenceSaving(true);
    try {
      const data = await localDataRequest("/api/source/jjwxc/preferences", {
        method: "POST",
        body: JSON.stringify({ backgroundSync: enabled }),
      });
      setBackgroundSync(data.backgroundSync !== false);
      setToast(enabled
        ? "已启用后台自动同步；只有登录或安全验证时才会显示晋江浏览器"
        : "已关闭后台模式；同步时会显示晋江专用浏览器");
    } catch (error) {
      setBackgroundSync(previous);
      setToast(error instanceof Error ? error.message : "无法保存后台同步设置");
    } finally {
      setSourcePreferenceSaving(false);
    }
  }

  function toggleFavorite(id: string) {
    if (favorites.has(id)) unarchiveRecommendation(id, "favorite");
    else archiveRecommendation(id, "favorite");
  }

  function archiveRecommendation(id: string, destination: "favorite" | "uninterested") {
    setArchivedRecommendations((current) => ({ ...current, [id]: destination }));
    setNetworkLibraryBooks((current) => current.map((book) => book.id === id ? {
      ...book,
      favorite: destination === "favorite",
      uninterested: destination === "uninterested",
    } : book));
    if (destination === "favorite") {
      setFavorites((current) => new Set([...current, id]));
      setFeedback((current) => {
        if (current[id] !== "down") return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
      setToast("已收入收藏，之后的推荐会跳过这本书");
      syncBookAction(id, { favorite: true, uninterested: false });
    } else {
      setFavorites((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      setFeedback((current) => ({ ...current, [id]: "down" }));
      setToast("已标记不感兴趣，之后不再推荐");
      syncBookAction(id, { favorite: false, uninterested: true });
    }
  }

  function unarchiveRecommendation(id: string, destination: "favorite" | "uninterested") {
    setArchivedRecommendations((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setNetworkLibraryBooks((current) => current.map((book) => book.id === id ? {
      ...book,
      favorite: destination === "favorite" ? false : book.favorite,
      uninterested: destination === "uninterested" ? false : book.uninterested,
    } : book));
    if (destination === "favorite") {
      setFavorites((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      syncBookAction(id, { favorite: false });
      setToast("已取消收藏并移回关系网络");
    } else {
      setFeedback((current) => {
        const next = { ...current };
        if (next[id] === "down") delete next[id];
        return next;
      });
      syncBookAction(id, { uninterested: false });
      setToast("已取消不感兴趣并移回关系网络");
    }
  }

  function restoreArchivedRecommendations(destination?: "favorite" | "uninterested") {
    const targetIds = new Set<string>();
    Object.entries(networkArchiveState).forEach(([id, state]) => {
      if (!destination || state === destination) targetIds.add(id);
    });
    setArchivedRecommendations((current) => Object.fromEntries(
      Object.entries(current).filter(([, state]) => destination && state !== destination),
    ));
    setNetworkLibraryBooks((current) => current.map((book) => targetIds.has(book.id) ? {
      ...book,
      favorite: destination === "uninterested" ? book.favorite : false,
      uninterested: destination === "favorite" ? book.uninterested : false,
    } : book));
    setFavorites((current) => new Set([...current].filter((id) => (
      destination === "uninterested" || !targetIds.has(id)
    ))));
    setFeedback((current) => {
      const next = { ...current };
      if (destination !== "favorite") {
        targetIds.forEach((id) => {
          if (next[id] === "down") delete next[id];
        });
      }
      return next;
    });
    targetIds.forEach((id) => syncBookAction(id, {
      ...(destination !== "uninterested" ? { favorite: false } : {}),
      ...(destination !== "favorite" ? { uninterested: false } : {}),
    }));
    setToast(targetIds.size ? `已将 ${targetIds.size} 本书移回关系网络` : "这个书架目前是空的");
  }

  function giveFeedback(id: string, value: Feedback) {
    setFeedback((current) => {
      const next = { ...current };
      if (next[id] === value) delete next[id];
      else next[id] = value;
      return next;
    });
    setToast(value === "up" ? "已记住：想看更多相似作品" : "已记住：减少这类推荐");
    syncBookAction(id, value === "up" ? { liked: feedback[id] !== "up" } : { uninterested: feedback[id] !== "down" });
  }

  function addCustomTag(id: string, preset?: string) {
    const value = (preset ?? tagDraft).trim().slice(0, 24);
    if (!value) return;
    const nextTags = Array.from(new Set([...(customTags[id] ?? []), value]));
    setCustomTags((current) => ({
      ...current,
      [id]: Array.from(new Set([...(current[id] ?? []), value])),
    }));
    setNetworkLibraryBooks((current) => current.map((book) => book.id === id ? {
      ...book,
      userTags: Array.from(new Set([...book.userTags, value])),
    } : book));
    syncBookAction(id, { userTags: nextTags });
    setTagDraft("");
    setActiveTagger(null);
    setToast(`已将“${value}”加入你的偏好词典`);
  }

  function focusBookFromChat(bookId: string) {
    const index = rankedBooks.findIndex((book) => book.id === bookId);
    if (index < 0) {
      setToast("这本书已经不在当前结果中，请重新执行对应条件的寻书");
      return;
    }
    if (viewMode === "list" && index >= resultLimit) setResultLimit(index + 1);
    focusRequestCounter.current += 1;
    setFocusTarget({ id: bookId, requestId: focusRequestCounter.current });
    window.setTimeout(() => {
      const target = viewMode === "list"
        ? document.getElementById(`book-result-${bookId}`)
        : document.getElementById("results");
      target?.scrollIntoView({ behavior: "smooth", block: viewMode === "list" ? "center" : "start" });
    }, 80);
  }

  async function sendAgent() {
    const query = agentInput.trim();
    if (!query || agentThinking) return;
    setAgentInput("");
    const nextMessages: Message[] = [...messages, { role: "user", content: query }];
    setMessages(nextMessages);
    setAgentThinking(true);

    const searchableTags = [
      ...coreTagGroups.flatMap((group) => group.tags.filter((tag) => tag !== "不限")),
      ...platformTags.map((tag) => tag.name),
    ];
    const loweredQuery = query.toLocaleLowerCase("zh-CN");
    const detected = new Set(searchableTags.filter((tag) => loweredQuery.includes(tag.toLocaleLowerCase("zh-CN"))));
    if (query.includes("玄幻")) detected.add("奇幻");
    if (query.includes("冒险") && ![...detected].some((tag) => tag.includes("冒险"))) detected.add("大冒险");
    const effectiveTags = new Set([...selectedTags, ...detected]);
    if (detected.size) setSelectedTags(effectiveTags);

    let detectedTimeTag = timeTags.find((tag) => query.includes(tag.label));
    if (!detectedTimeTag) {
      detectedTimeTag = detectRelativeTimeTag(query);
      if (detectedTimeTag) setAgentTimeTag(detectedTimeTag);
    }
    const effectiveTimeTag = detectedTimeTag || selectedTimeTag;
    const effectiveTimeRange = resolveTimeTagRange(effectiveTimeTag);
    if (detectedTimeTag) setSelectedTimeTagId(detectedTimeTag.id);
    const detectedWordCount = [...WORD_COUNT_FILTER_TAGS].reverse().find((tag) => query.includes(tag.label));
    const detectedFavoriteCount = [...FAVORITE_COUNT_FILTER_TAGS].reverse().find((tag) => query.includes(tag.label));
    const effectiveWordCount = detectedWordCount || selectedWordCount;
    const effectiveFavoriteCount = detectedFavoriteCount || selectedFavoriteCount;
    if (detectedWordCount) setSelectedWordCountId(detectedWordCount.id);
    if (detectedFavoriteCount) setSelectedFavoriteCountId(detectedFavoriteCount.id);
    const shouldSearch = detected.size > 0
      || Boolean(detectedTimeTag)
      || Boolean(detectedWordCount)
      || Boolean(detectedFavoriteCount)
      || /找|推荐|想看|看看|来(?:点|本)|小说|书|继续|再来|换一批|还有/.test(query);

    try {
      let candidateBooks = catalogBooks;
      let searchSource = catalogInfo.source;
      let imported = 0;
      if (shouldSearch) {
        const searchData = await localDataRequest("/api/search", {
          method: "POST",
          body: JSON.stringify({
            selectedTags: [...effectiveTags],
            publishedAfter: effectiveTimeRange?.publishedAfter,
            publishedBefore: effectiveTimeRange?.publishedBefore,
            minWordCount: effectiveWordCount?.value,
            minFavoriteCount: effectiveFavoriteCount?.value,
          }),
        });
        candidateBooks = Array.isArray(searchData.books) ? searchData.books : [];
        searchSource = searchData.source ?? "local";
        imported = searchData.imported ?? 0;
        const queuedDetails = Number(searchData.detailSyncQueued || 0);
        setCatalogBooks(candidateBooks);
        setCatalogInfo({
          eligibleCount: searchData.eligibleCount ?? candidateBooks.length,
          source: searchSource,
          imported,
        });
        void refreshNetworkLibrary();
        setResultLimit(12);
        setFocusTarget(null);
        setToast(searchSource === "jjwxc"
          ? `晋江补充 ${imported} 条${queuedDetails ? `，后台同步 ${queuedDetails} 本详情` : ""}`
          : `已从本地书库找到 ${candidateBooks.length} 本候选`);
        if (!candidateBooks.length) {
          setMessages((current) => [...current, {
            role: "assistant",
            content: "我已经先查过本地书库，并在候选不足时尝试补充来源，但这组条件暂时没有找到可用书目。可以放宽一个标签或扩大发表时间范围。",
          }]);
          return;
        }
      }

      const previouslyRecommended = new Set(messages.flatMap((message) => message.bookRefs?.map((book) => book.id) ?? []));
      const rankedCandidates = candidateBooks
        .filter((book) => !archivedRecommendations[book.id])
        .map((book) => ({ ...book, match: scoreFor(book, effectiveTags, feedback[book.id], favorites.has(book.id)) }))
        .sort((a, b) => b.match - a.match);
      const unseenCandidates = rankedCandidates.filter((book) => !previouslyRecommended.has(book.id));
      const candidatePool = (unseenCandidates.length ? unseenCandidates : rankedCandidates).slice(0, 8);

      if (config.provider !== "local" && config.apiKey) {
        const response = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            config,
            messages: nextMessages.slice(-8),
            context: {
              selectedTags: [...effectiveTags],
              publicationTime: effectiveTimeTag?.label || null,
              publicationRange: effectiveTimeRange,
              minimumWordCount: effectiveWordCount?.value || null,
              minimumFavoriteCount: effectiveFavoriteCount?.value || null,
              profileTags,
              favorites: [...favorites],
              feedback,
              searchPerformed: shouldSearch,
              searchSource,
              imported,
              excludedBookIds: [...previouslyRecommended],
              candidateBooks: shouldSearch ? candidatePool.map((book) => ({
                id: book.id,
                title: book.title,
                author: book.author,
                source: book.source,
                status: book.status,
                length: book.meta,
                tags: book.tags,
                description: book.description.slice(0, 240),
                publishedAt: book.details?.publishedAt || "",
              })) : [],
            },
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "模型响应失败");
        const candidateMap = new Map(candidatePool.map((book) => [book.id, book]));
        const recommendedIds = Array.isArray(data.recommendedBookIds)
          ? data.recommendedBookIds.filter((id: unknown): id is string => typeof id === "string" && candidateMap.has(id)).slice(0, 4)
          : [];
        const bookRefs = recommendedIds.map((id: string) => ({ id, title: candidateMap.get(id)!.title }));
        let content = cleanAgentText(data.content || "我已根据当前条件完成分析。");
        if (bookRefs.length && !bookRefs.some((book) => content.includes(book.title))) {
          content += ` 可查看${bookRefs.map((book) => `《${book.title}》`).join("、")}。`;
        }
        setMessages((current) => [...current, { role: "assistant", content, bookRefs }]);
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 420));
        if (shouldSearch && candidatePool.length) {
          const choices = candidatePool.slice(0, 2);
          const bookRefs = choices.map((book) => ({ id: book.id, title: book.title }));
          const sourceText = searchSource === "jjwxc"
            ? "我先查了本地书库；候选不足后，又从晋江补充了书目"
            : "我先从本地书库完成了筛选";
          const reply = `${sourceText}。可以先看${choices.map((book) => `《${book.title}》（${book.author}）`).join("和")}。它们已显示在结果区，点击书名可以定位。`;
          setMessages((current) => [...current, { role: "assistant", content: reply, bookRefs }]);
        } else {
          let reply = query === "你好" || query === "您好"
            ? "你好，我是觅文里的寻书助手。告诉我想看的题材、视角、关系类型或发表时间，我会先查本地书库。"
            : "收到。我会把这句话作为本次意图，而不是永久偏好。";
          if (/节奏|快|爽/.test(query)) reply = "明白，这一轮会提高剧情推进和高燃标签的权重，降低慢热作品。你可以继续告诉我题材或视角，我再执行寻书。";
          else if (/不要|排除|不喜欢/.test(query)) reply = "已作为负向条件记录在本次搜索中。除非你在结果上再次点“少推荐”，否则不会直接写入长期偏好。";
          setMessages((current) => [...current, { role: "assistant", content: reply }]);
        }
      }
    } catch (error) {
      setMessages((current) => [
        ...current,
        { role: "assistant", content: `这次寻书没有完成：${error instanceof Error ? error.message : "未知错误"}。如果晋江浏览器正在等待登录或验证，请处理后再说“继续”。` },
      ]);
    } finally {
      setAgentThinking(false);
    }
  }

  function saveConfig() {
    const safeConfig = { ...config, apiKey: "" };
    sessionStorage.setItem("miwen-agent-config", JSON.stringify(safeConfig));
    setSettingsOpen(false);
    setToast(config.provider === "local" ? "已启用本地演示 Agent" : "模型配置已在本次会话中启用");
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="觅文首页">
          <span className="brand-mark"><span>觅</span></span>
          <span>觅文</span>
        </a>
        <nav className="nav-links" aria-label="主导航">
          <a className="active" href="#discover">发现</a>
          <a href="#results">书架 <span className="nav-count">{favorites.size}</span></a>
          <Link href="/tags">标签</Link>
          <Link href="/library">本地书库</Link>
          <button type="button" onClick={() => setMemoryOpen(true)}>偏好</button>
        </nav>
        <button className="agent-status" type="button" onClick={() => setSettingsOpen(true)}>
          <span className="status-dot" />
          <span><small>寻书 Agent</small>{config.provider === "local" ? "本地书库" : config.model}</span>
          <span className="chevron">⌄</span>
        </button>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="eyebrow"><Spark small /> 让喜好成为你的寻书线索</p>
          <h1>这次，想进入<br />怎样的故事？</h1>
          <p className="hero-lede">组合标签，也可以直接说给 Agent 听。它会跨站整理线索，并说明每一本为什么适合你。</p>
          <div className="trust-row">
            <span><b>1</b> 个已接入来源</span><i />
            <span><b>可解释</b> 推荐</span><i />
            <span><b>你掌控</b> 偏好记忆</span>
          </div>
        </div>

        <div className="query-card" id="discover">
          <div className="query-head">
            <div>
              <span className="step">01</span>
              <h2>拼出这次的阅读心情</h2>
            </div>
            <button className="clear-button" type="button" onClick={() => {
              setSelectedTags(new Set());
              setSelectedTimeTagId(null);
              setSelectedWordCountId(null);
              setSelectedFavoriteCountId(null);
            }}>清空</button>
          </div>

          <div className="tag-groups">
            {visibleCoreTagGroups.map((group) => (
              <div className="tag-group" key={group.label}>
                <span className="tag-label">{group.label}</span>
                <div className="tag-list">
                  {group.tags.map((tag) => {
                    const groupValues = group.tags.filter((item) => item !== "不限");
                    const active = tag === "不限"
                      ? !groupValues.some((item) => selectedTags.has(item))
                      : selectedTags.has(tag);
                    return (
                      <button className={`tag ${active ? "selected" : ""}`} type="button" key={tag} onClick={() => toggleTag(tag, group.tags)} aria-pressed={active}>
                        {active && <span>✓</span>}{tag}{!active && <span className="plus">＋</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="tag-group time-filter-group">
              <span className="tag-label">发表时间</span>
              <div className="tag-list">
                <button className={`tag ${selectedTimeTagId === null ? "selected" : ""}`} type="button" onClick={() => setSelectedTimeTagId(null)} aria-pressed={selectedTimeTagId === null}>
                  {selectedTimeTagId === null && <span>✓</span>}不限{selectedTimeTagId !== null && <span className="plus">＋</span>}
                </button>
                {timeTags.map((tag) => {
                  const active = selectedTimeTagId === tag.id;
                  return (
                    <button className={`tag time-tag ${active ? "selected" : ""}`} type="button" key={tag.id} onClick={() => setSelectedTimeTagId(active ? null : tag.id)} aria-pressed={active} title={tag.mode === "range" ? `${tag.start} 至 ${tag.end}` : tag.label}>
                      {active && <span>✓</span>}{tag.label}{!active && <span className="plus">＋</span>}
                    </button>
                  );
                })}
                <Link className="manage-time-tags-link" href="/tags#time-tags">管理时间标签</Link>
              </div>
            </div>
            <div className="tag-group numeric-filter-group">
              <span className="tag-label">最低字数</span>
              <div className="tag-list">
                <button className={`tag ${selectedWordCountId === null ? "selected" : ""}`} type="button" onClick={() => setSelectedWordCountId(null)} aria-pressed={selectedWordCountId === null}>
                  {selectedWordCountId === null && <span>✓</span>}不限{selectedWordCountId !== null && <span className="plus">＋</span>}
                </button>
                {WORD_COUNT_FILTER_TAGS.map((tag) => {
                  const active = selectedWordCountId === tag.id;
                  return (
                    <button className={`tag numeric-tag ${active ? "selected" : ""}`} type="button" key={tag.id} onClick={() => setSelectedWordCountId(active ? null : tag.id)} aria-pressed={active}>
                      {active && <span>✓</span>}{tag.label}{!active && <span className="plus">＋</span>}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="tag-group numeric-filter-group">
              <span className="tag-label">最低收藏</span>
              <div className="tag-list">
                <button className={`tag ${selectedFavoriteCountId === null ? "selected" : ""}`} type="button" onClick={() => setSelectedFavoriteCountId(null)} aria-pressed={selectedFavoriteCountId === null}>
                  {selectedFavoriteCountId === null && <span>✓</span>}不限{selectedFavoriteCountId !== null && <span className="plus">＋</span>}
                </button>
                {FAVORITE_COUNT_FILTER_TAGS.map((tag) => {
                  const active = selectedFavoriteCountId === tag.id;
                  return (
                    <button className={`tag numeric-tag ${active ? "selected" : ""}`} type="button" key={tag.id} onClick={() => setSelectedFavoriteCountId(active ? null : tag.id)} aria-pressed={active}>
                      {active && <span>✓</span>}{tag.label}{!active && <span className="plus">＋</span>}
                    </button>
                  );
                })}
                <Link className="manage-time-tags-link" href="/tags#numeric-filters">查看筛选说明</Link>
              </div>
            </div>
            {pinnedTags.length > 0 && (
              <div className="tag-group personal-main-tags">
                <span className="tag-label">已固定</span>
                <div className="tag-list">
                  {pinnedTags.map((tag) => {
                    const active = selectedTags.has(tag);
                    return (
                      <button className={`tag ${active ? "selected" : ""}`} type="button" key={tag} onClick={() => toggleTag(tag)} aria-pressed={active}>
                        {active && <span>✓</span>}{tag}{!active && <span className="plus">＋</span>}
                      </button>
                    );
                  })}
                  <Link className="manage-tags-link" href="/tags">管理固定标签</Link>
                </div>
              </div>
            )}
            <div className="tag-group inspiration-tag-group">
              <span className="tag-label">换一批</span>
              <div className="tag-list">
                {inspirationTags.map((tag) => {
                  const active = selectedTags.has(tag);
                  return (
                    <button className={`tag ${active ? "selected" : ""}`} type="button" key={tag} onClick={() => toggleTag(tag)} aria-pressed={active}>
                      {active && <span>✓</span>}{tag}{!active && <span className="plus">＋</span>}
                    </button>
                  );
                })}
                <button className="refresh-tags-button" type="button" onClick={() => setTagBatch((value) => value + 1)} aria-label="换一批灵感标签">↻ 换一批</button>
              </div>
            </div>
          </div>

          <div className="query-footer">
            <p>
              已组合 <strong>{selectedTags.size + (selectedTimeTagId ? 1 : 0) + (selectedWordCountId ? 1 : 0) + (selectedFavoriteCountId ? 1 : 0)}</strong> 个标签
              {selectedTimeTag && <span> · {selectedTimeTag.label}</span>}
              {selectedWordCount && <span> · {selectedWordCount.label}</span>}
              {selectedFavoriteCount && <span> · {selectedFavoriteCount.label}</span>}
            </p>
            <button className="primary-button" type="button" onClick={runSearch} disabled={searching}>
              <Spark small /> {searching ? "正在分析站点与偏好…" : "让 Agent 寻书"}<span>→</span>
            </button>
          </div>
        </div>
      </section>

      <section className="content-grid">
        <div className="results-column" id="results">
          <div className="section-heading">
            <div>
              <p className="eyebrow muted">本轮结果 · {catalogInfo.source === "jjwxc" ? "晋江已补充" : catalogInfo.source === "local" ? "本地书库" : "演示书目"}</p>
              <h2>{viewMode === "network" ? "旋转球形书库，探索故事之间的关系" : "Agent 为你挑出的故事"}</h2>
              <p>{viewMode === "network"
                ? <>当前条件下已载入 <b>{networkBooks.length}</b> 本书{(selectedTags.size || selectedTimeTag || selectedWordCount || selectedFavoriteCount) ? `（本地共 ${networkLibraryBooks.length} 本）` : ""}，旋转球体可探索当前视野之外的节点</>
                : <>综合标签、书架与最近反馈排序，当前有 <b>{rankedBooks.length}</b> 本未操作候选{catalogInfo.imported ? `，本轮新入库 ${catalogInfo.imported} 条` : ""}</>
              }</p>
            </div>
            <div className="results-controls">
              <div className="view-switch" role="group" aria-label="结果展示方式">
                <button className={viewMode === "network" ? "active" : ""} type="button" onClick={() => setViewMode("network")} aria-pressed={viewMode === "network"}><span>⌘</span> 关系网络</button>
                <button className={viewMode === "list" ? "active" : ""} type="button" onClick={() => setViewMode("list")} aria-pressed={viewMode === "list"}><span>☷</span> 条目</button>
              </div>
              {viewMode === "list" && (
                <label className="sort-select">
                  <span>排序</span>
                  <select value={sort} onChange={(event) => setSort(event.target.value)}>
                    <option value="match">匹配度最高</option>
                    <option value="length">篇幅更短</option>
                  </select>
                </label>
              )}
            </div>
          </div>

          {viewMode === "network" ? (
            <NovelNetwork
              books={networkBooks}
              selectedTags={selectedTags}
              archiveState={networkArchiveState}
              onArchive={archiveRecommendation}
              onUnarchive={unarchiveRecommendation}
              onRestore={restoreArchivedRecommendations}
              onRequestDetails={loadBookDetails}
              userTags={customTags}
              onAddUserTag={addCustomTag}
              focusTarget={focusTarget}
              detailsLoadingId={detailsLoadingId}
            />
          ) : <>
          <div className="book-list">
            {rankedBooks.slice(0, resultLimit).map((book, index) => (
              <article id={`book-result-${book.id}`} className={`book-card ${feedback[book.id] === "down" ? "deprioritized" : ""} ${focusTarget?.id === book.id ? "chat-focused" : ""}`} key={book.id}>
                <a
                  className={`book-cover book-cover-link ${book.cover}`}
                  href={book.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`在原站打开《${book.title}》`}
                  title="去原站查看"
                >
                  <span className="cover-index">0{index + 1}</span>
                  <strong>{book.mark}</strong>
                  <small>{book.title}</small>
                </a>
                <div className="book-main">
                  <div className="book-topline">
                    <span className={`source ${book.sourceTone}`}>{book.source}</span>
                    <span>{book.status}</span><span>·</span><span>{book.meta}</span>
                  </div>
                  <div className="book-title-row">
                    <div>
                      <h3><a className="book-title-link" href={book.url} target="_blank" rel="noreferrer" title="去原站查看">{book.title}<span aria-hidden="true">↗</span></a></h3>
                      <p>作者 · {book.author}</p>
                    </div>
                    <div className="match-score"><strong>{book.match}%</strong><span>与你匹配</span></div>
                  </div>
                  <p className="book-description">{book.description.length > 260 ? `${book.description.slice(0, 260)}…` : book.description}</p>
                  {book.details?.fetchedAt && (
                    <div className="book-stat-strip" aria-label="晋江作品数据">
                      <span>章均点击 <b>{book.details.nonVAvgClicks?.toLocaleString("zh-CN") ?? "—"}</b></span>
                      <span>书评 <b>{book.details.reviewCount?.toLocaleString("zh-CN") ?? "—"}</b></span>
                      <span>收藏 <b>{book.details.favoriteCount?.toLocaleString("zh-CN") ?? "—"}</b></span>
                      <span>积分 <b>{book.details.score.toLocaleString("zh-CN")}</b></span>
                    </div>
                  )}
                  <div className="book-tags">
                    {book.tags.slice(0, 5).map((tag) => <span className={selectedTags.has(tag) ? "hit" : ""} key={tag}>{tag}</span>)}
                    {(customTags[book.id] ?? []).map((tag) => <span className="personal" key={tag}>◌ {tag}</span>)}
                    {activeTagger === book.id ? (
                      <input
                        className="inline-tag-input"
                        autoFocus
                        value={tagDraft}
                        onChange={(event) => setTagDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            addCustomTag(book.id);
                          }
                          if (event.key === "Escape") {
                            setTagDraft("");
                            setActiveTagger(null);
                          }
                        }}
                        onBlur={() => { setTagDraft(""); setActiveTagger(null); }}
                        placeholder="输入标签后回车"
                        aria-label={`给《${book.title}》添加用户标签`}
                      />
                    ) : (
                      <button className="add-tag-chip" type="button" onClick={() => { setActiveTagger(book.id); setTagDraft(""); }} title="添加用户标签" aria-label={`给《${book.title}》添加用户标签`}>＋</button>
                    )}
                  </div>
                  <div className="book-actions">
                    <div className="feedback-actions" aria-label="推荐反馈">
                      <button className={feedback[book.id] === "up" ? "active" : ""} type="button" onClick={() => giveFeedback(book.id, "up")} title="想看更多相似作品">♡ <span>更想看</span></button>
                      <button className={feedback[book.id] === "down" ? "active down" : ""} type="button" onClick={() => giveFeedback(book.id, "down")} title="减少此类推荐">− <span>少推荐</span></button>
                      <button className={`save-button ${favorites.has(book.id) ? "saved" : ""}`} type="button" onClick={() => toggleFavorite(book.id)} title="加入书架">{favorites.has(book.id) ? "★" : "☆"}</button>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
          {resultLimit < rankedBooks.length ? (
            <button className="load-more" type="button" onClick={() => setResultLimit((value) => value + 12)}>再看一组不同方向的推荐 <span>↓</span></button>
          ) : (
            <p className="end-note">这轮本地候选已经到底了。调整标签或告诉 Agent 新条件，可以得到另一组排序。</p>
          )}
          </>}
        </div>

        <aside className={`agent-panel floating-agent ${agentCollapsed ? "collapsed" : ""}`} aria-label="寻书 Agent 对话">
          <div className="agent-panel-head">
            <div className="agent-avatar"><Spark /></div>
            <div><h2>微澜 <span>Agent</span></h2><p><span className="status-dot" />正在理解你的阅读意图</p></div>
            <div className="agent-panel-controls">
              <button type="button" onClick={() => setSettingsOpen(true)} aria-label="打开 Agent 设置" title="Agent 设置">⚙</button>
              <button
                type="button"
                onClick={() => setAgentCollapsed((value) => !value)}
                aria-label={agentCollapsed ? "展开 Agent" : "折叠 Agent"}
                aria-expanded={!agentCollapsed}
                title={agentCollapsed ? "展开对话" : "折叠对话"}
              >
                {agentCollapsed ? "＋" : "−"}
              </button>
            </div>
          </div>

          <div className="agent-panel-body">
          <div className="memory-card">
            <div className="memory-title"><span>本轮记忆</span><button type="button" onClick={() => setMemoryOpen(true)}>查看全部 →</button></div>
            <p>根据 12 次收藏与 7 次反馈，我暂时这样理解你：</p>
            <div className="memory-chips">{profileTags.map((tag) => <span key={tag}>＋ {tag}</span>)}</div>
            <div className="avoid-note"><b>−</b><span><strong>近期少推荐</strong>男主中心、纯恋爱拉扯</span></div>
          </div>

          <div className="chat-area" aria-live="polite">
            <div className="date-divider"><span>今天 · 本次寻书</span></div>
            {messages.map((message, index) => (
              <div className={`message ${message.role}`} key={`${message.role}-${index}`}>
                {message.role === "assistant" && <span className="mini-avatar"><Spark small /></span>}
                <p><MessageContent message={message} onBookClick={focusBookFromChat} /></p>
              </div>
            ))}
            {agentThinking && <div className="message assistant"><span className="mini-avatar"><Spark small /></span><p className="thinking"><i /><i /><i /></p></div>}
            <div ref={chatEnd} />
          </div>

          <div className="suggestions">
            <button type="button" onClick={() => setAgentInput("节奏再快一点，不要太慢热")}>节奏再快一点</button>
            <button type="button" onClick={() => setAgentInput("更看重世界观和设定")}>更看重世界观</button>
          </div>
          <div className="chat-input">
            <textarea value={agentInput} onChange={(event) => setAgentInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendAgent(); } }} placeholder="补充条件，或告诉我哪里不对…" rows={2} />
            <button type="button" onClick={sendAgent} disabled={!agentInput.trim() || agentThinking} aria-label="发送给 Agent">↑</button>
          </div>
          <p className="privacy-note">对话默认只用于你的偏好分析 · <button type="button" onClick={() => setMemoryOpen(true)}>管理记忆</button></p>
          </div>
        </aside>
      </section>

      <footer>
        <a className="brand footer-brand" href="#top"><span className="brand-mark"><span>觅</span></span><span>觅文</span></a>
        <p>让每一次选择，都把你带向更合心意的故事。</p>
        <span>本地 SQLite 书库 · 晋江公开书目信息</span>
      </footer>

      {settingsOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setSettingsOpen(false)}>
          <section className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
            <button className="modal-close" type="button" onClick={() => setSettingsOpen(false)} aria-label="关闭">×</button>
            <p className="eyebrow"><Spark small /> Agent 配置</p>
            <h2 id="settings-title">选择谁来理解你的阅读偏好</h2>
            <p className="modal-lede">外部模型会参与对话、偏好归纳与推荐评估；搜索来源接入后，也可让它处理候选结果。</p>

            <div className="provider-grid">
              {[
                ["local", "本地演示", "无需密钥"],
                ["openai", "OpenAI", "GPT 系列"],
                ["deepseek", "DeepSeek", "Chat / Reasoner"],
                ["custom", "兼容接口", "自定义模型"],
              ].map(([value, label, note]) => (
                <button className={config.provider === value ? "active" : ""} type="button" key={value} onClick={() => setConfig((current) => ({ ...current, provider: value, model: value === "local" ? "本地偏好分析器" : value === "openai" ? "gpt-5-mini" : value === "deepseek" ? "deepseek-chat" : current.model, endpoint: value === "openai" ? "https://api.openai.com/v1/chat/completions" : value === "deepseek" ? "https://api.deepseek.com/chat/completions" : value === "local" ? "" : current.endpoint }))}>
                  <span>{label}</span><small>{note}</small>
                </button>
              ))}
            </div>

            <div className="source-connector">
              <div>
                <span className="source jj">晋江文学城</span>
                <h3>浏览器搜索连接</h3>
                <p>搜索只在本地候选不超过 50 本时触发。后台模式不会主动切到晋江页面；登录或安全验证仍需你手动完成。</p>
              </div>
              <div className="source-connector-controls">
                <label className="switch-row background-sync-switch">
                  <span><strong>后台自动同步</strong><small>{backgroundSync ? "已开启 · 不打断当前浏览" : "已关闭 · 同步时显示页面"}</small></span>
                  <input
                    type="checkbox"
                    checked={backgroundSync}
                    disabled={sourcePreferenceSaving}
                    onChange={(event) => updateBackgroundSync(event.target.checked)}
                  />
                  <i />
                </label>
                <button className="secondary-button" type="button" onClick={connectJjwxc} disabled={sourceConnecting}>
                  {sourceConnecting ? "正在打开…" : "连接 / 登录晋江"}
                </button>
              </div>
            </div>

            {config.provider !== "local" && (
              <div className="form-grid">
                <label><span>模型名称</span><input value={config.model} onChange={(event) => setConfig((current) => ({ ...current, model: event.target.value }))} placeholder="例如 gpt-5-mini" /></label>
                <label><span>API 地址</span><input value={config.endpoint} onChange={(event) => setConfig((current) => ({ ...current, endpoint: event.target.value }))} placeholder="https://…/chat/completions" /></label>
                <label className="full"><span>API 密钥</span><input type="password" autoComplete="off" value={config.apiKey} onChange={(event) => setConfig((current) => ({ ...current, apiKey: event.target.value }))} placeholder="仅在本次浏览器会话中使用" /></label>
              </div>
            )}

            <div className="settings-section">
              <div><h3>分析深度</h3><p>影响响应速度与推荐解释的细致程度</p></div>
              <div className="segmented">
                {["fast", "balanced", "deep"].map((depth) => <button className={config.depth === depth ? "active" : ""} type="button" key={depth} onClick={() => setConfig((current) => ({ ...current, depth }))}>{depth === "fast" ? "快速" : depth === "balanced" ? "平衡" : "深度"}</button>)}
              </div>
            </div>

            <div className="settings-section memory-settings">
              <div><h3>允许 Agent 记住</h3><p>你可以随时查看、修改或删除</p></div>
              {[
                ["rememberChats", "对话中明确说出的喜好"],
                ["rememberActions", "收藏、标签与点击行为"],
                ["rememberDislikes", "少推荐与跳过原因"],
              ].map(([key, label]) => (
                <label className="switch-row" key={key}><span>{label}</span><input type="checkbox" checked={Boolean(config[key as keyof typeof config])} onChange={(event) => setConfig((current) => ({ ...current, [key]: event.target.checked }))} /><i /></label>
              ))}
            </div>

            <div className="key-note"><span>⌾</span><p><strong>密钥不会写入偏好记忆</strong>当前原型仅在本次页面会话中使用密钥，并通过站点接口转发请求。</p></div>
            <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setSettingsOpen(false)}>取消</button><button className="primary-button compact" type="button" onClick={saveConfig}>保存并启用</button></div>
          </section>
        </div>
      )}

      {memoryOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setMemoryOpen(false)}>
          <section className="modal memory-modal" role="dialog" aria-modal="true" aria-labelledby="memory-title">
            <button className="modal-close" type="button" onClick={() => setMemoryOpen(false)} aria-label="关闭">×</button>
            <p className="eyebrow"><Spark small /> 可控记忆</p>
            <h2 id="memory-title">Agent 目前怎样理解你</h2>
            <p className="modal-lede">这些线索来自演示行为和你添加的个人标签。删除后会立即退出推荐依据。</p>
            <div className="memory-list">
              <div><span className="memory-symbol positive">＋</span><div><strong>长期偏好</strong><p>女性成长、世界探索、弱感情线、设定推动剧情</p></div><button type="button" onClick={() => setToast("编辑功能将在接入账户后开放")}>编辑</button></div>
              <div><span className="memory-symbol session">◌</span><div><strong>本次意图</strong><p>{[
                ...selectedTags,
                ...(selectedTimeTag ? [selectedTimeTag.label] : []),
                ...(selectedWordCount ? [selectedWordCount.label] : []),
                ...(selectedFavoriteCount ? [selectedFavoriteCount.label] : []),
              ].join("、") || "尚未选择标签"}</p></div><button type="button" onClick={() => {
                setSelectedTags(new Set());
                setSelectedTimeTagId(null);
                setSelectedWordCountId(null);
                setSelectedFavoriteCountId(null);
                setToast("已清空本次意图");
              }}>清空</button></div>
              <div><span className="memory-symbol negative">−</span><div><strong>减少推荐</strong><p>男主中心、纯恋爱拉扯、长期不推进的慢热开篇</p></div><button type="button" onClick={() => setToast("已保留当前排除项")}>管理</button></div>
              <div><span className="memory-symbol archived">↘</span><div><strong>已归档推荐</strong><p>{Object.keys(archivedRecommendations).length ? `${Object.keys(archivedRecommendations).length} 本书已通过拖拽退出推荐流` : "还没有通过拖拽隐藏的书"}</p></div><button type="button" disabled={!Object.keys(archivedRecommendations).length} onClick={restoreArchivedRecommendations}>恢复</button></div>
            </div>
            <button className="primary-button compact full-width" type="button" onClick={() => setMemoryOpen(false)}>知道了</button>
          </section>
        </div>
      )}

      {detailSyncStatus && detailSyncStatus.libraryTotal > 0 && (
        <aside
          className={`sync-progress-card ${detailSyncStatus.maintenanceDue === 0 ? "complete" : ""} ${detailSyncStatus.paused ? "paused" : ""}`}
          aria-live="polite"
          aria-label="本地详情同步状态"
        >
          <span className="sync-progress-icon">{detailSyncStatus.maintenanceDue === 0 ? "✓" : detailSyncStatus.paused ? "!" : "↻"}</span>
          <div className="sync-progress-main">
            <strong>
              {detailSyncStatus.maintenanceDue > 0
                ? `本地同步更新进度 ${detailSyncStatus.maintenanceUpToDate}/${detailSyncStatus.libraryTotal}`
                : `本地 ${detailSyncStatus.libraryTotal} 本书均已更新`}
            </strong>
            <div className="sync-progress-track" aria-hidden="true">
              <span style={{ width: `${Math.round((detailSyncStatus.maintenanceUpToDate / detailSyncStatus.libraryTotal) * 100)}%` }} />
            </div>
            <small>
              {detailSyncStatus.paused
                ? `队列已暂停 · ${detailSyncStatus.lastError || "等待晋江安全验证"}`
                : detailSyncStatus.failed > 0 && detailSyncStatus.pending === 0
                  ? `${detailSyncStatus.failed} 本更新失败 · 将在下次复查时重试`
                : detailSyncStatus.maintenanceDue > 0
                  ? `后台队列剩余 ${detailSyncStatus.pending} 本${detailSyncStatus.fetching ? " · 正在同步" : ""}`
                  : "SQLite 详情完整且均在 24 小时有效期内"}
            </small>
          </div>
        </aside>
      )}

      {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    </main>
  );
}
