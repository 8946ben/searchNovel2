import jjwxcTags from "@/data/jjwxc-tags.json";

export type CoreTagGroup = {
  key: "originality" | "orientation" | "view" | "era" | "type";
  label: string;
  tags: string[];
};

export type JjwxcTag = {
  id: string;
  name: string;
  nature: string;
};

export type TimeTag = {
  id: string;
  label: string;
  mode: "relative" | "range";
  days?: number;
  start?: string;
  end?: string;
};

export type NumericFilterTag = {
  id: string;
  label: string;
  value: number;
};

export type CoreTagVisibility = Record<CoreTagGroup["key"], string[]>;

export const PINNED_TAGS_STORAGE_KEY = "miwen-pinned-home-tags";
export const CUSTOM_TIME_TAGS_STORAGE_KEY = "miwen-custom-time-tags";
export const VISIBLE_CORE_TAGS_STORAGE_KEY = "miwen-visible-core-tags";
export const DEFAULT_PINNED_TAGS = ["成长", "群像", "无限流", "末世", "星际", "大冒险"];
export const TIME_PRESET_TAGS: TimeTag[] = [
  { id: "recent-30-days", label: "最近一个月", mode: "relative", days: 30 },
  { id: "recent-90-days", label: "最近三个月", mode: "relative", days: 90 },
  { id: "recent-365-days", label: "最近一年", mode: "relative", days: 365 },
];
export const WORD_COUNT_FILTER_TAGS: NumericFilterTag[] = [
  { id: "words-50000", label: "五万字以上", value: 50_000 },
  { id: "words-100000", label: "十万字以上", value: 100_000 },
];
export const FAVORITE_COUNT_FILTER_TAGS: NumericFilterTag[] = [
  { id: "favorites-1000", label: "1000收藏以上", value: 1_000 },
  { id: "favorites-2000", label: "2000收藏以上", value: 2_000 },
  { id: "favorites-5000", label: "5000收藏以上", value: 5_000 },
  { id: "favorites-10000", label: "1万收藏以上", value: 10_000 },
];

export const coreTagGroups: CoreTagGroup[] = [
  { key: "originality", label: "原创性", tags: ["不限", "原创", "衍生"] },
  { key: "orientation", label: "性向", tags: ["不限", "言情", "纯爱", "百合", "无CP", "多元"] },
  { key: "view", label: "视角", tags: ["不限", "男主", "女主", "主攻", "主受", "互攻", "不明", "其他", "双视角", "多视角"] },
  { key: "era", label: "时代", tags: ["不限", "近代现代", "古色古香", "架空历史", "幻想未来"] },
  {
    key: "type",
    label: "类型",
    tags: [
      "不限", "爱情", "武侠", "奇幻", "仙侠", "游戏", "传奇", "科幻", "童话", "惊悚",
      "悬疑", "剧情", "轻小说", "古典衍生", "东方衍生", "西方衍生", "其他衍生",
      "儿歌", "散文", "寓言", "童谣", "儿童小说",
    ],
  },
];

export const DEFAULT_VISIBLE_CORE_TAGS = Object.fromEntries(
  coreTagGroups.map((group) => [group.key, group.tags.filter((tag) => tag !== "不限")]),
) as CoreTagVisibility;

export const coreTagNames = new Set(coreTagGroups.flatMap((group) => group.tags.filter((tag) => tag !== "不限")));
export const platformTags = jjwxcTags as JjwxcTag[];

export const platformTagGroups = [
  { key: "story", label: "题材与风格", description: "晋江通用作品标签", tags: platformTags.filter((tag) => tag.nature === "5" || tag.nature === "9" || tag.nature === "10") },
  { key: "derivative", label: "衍生作品", description: "作品、IP 与衍生方向", tags: platformTags.filter((tag) => tag.nature === "4") },
  { key: "new", label: "新题材", description: "晋江新分类与轻小说方向", tags: platformTags.filter((tag) => tag.nature === "8") },
];

export function readPinnedTags() {
  if (typeof window === "undefined") return DEFAULT_PINNED_TAGS;
  try {
    const saved = JSON.parse(localStorage.getItem(PINNED_TAGS_STORAGE_KEY) || "null");
    return Array.isArray(saved) ? saved.filter((tag): tag is string => typeof tag === "string") : DEFAULT_PINNED_TAGS;
  } catch {
    return DEFAULT_PINNED_TAGS;
  }
}

export function readVisibleCoreTags(): CoreTagVisibility {
  if (typeof window === "undefined") return DEFAULT_VISIBLE_CORE_TAGS;
  try {
    const saved = JSON.parse(localStorage.getItem(VISIBLE_CORE_TAGS_STORAGE_KEY) || "null");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return DEFAULT_VISIBLE_CORE_TAGS;
    return Object.fromEntries(coreTagGroups.map((group) => {
      const allowed = new Set(group.tags.filter((tag) => tag !== "不限"));
      const selected = Array.isArray(saved[group.key])
        ? saved[group.key].filter((tag: unknown): tag is string => typeof tag === "string" && allowed.has(tag))
        : DEFAULT_VISIBLE_CORE_TAGS[group.key];
      return [group.key, selected];
    })) as CoreTagVisibility;
  } catch {
    return DEFAULT_VISIBLE_CORE_TAGS;
  }
}

export function readCustomTimeTags(): TimeTag[] {
  if (typeof window === "undefined") return [];
  try {
    const saved = JSON.parse(localStorage.getItem(CUSTOM_TIME_TAGS_STORAGE_KEY) || "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter((tag): tag is TimeTag => (
      tag
      && typeof tag.id === "string"
      && typeof tag.label === "string"
      && tag.mode === "range"
      && typeof tag.start === "string"
      && typeof tag.end === "string"
      && /^\d{4}-\d{2}-\d{2}$/.test(tag.start)
      && /^\d{4}-\d{2}-\d{2}$/.test(tag.end)
      && tag.start <= tag.end
    ));
  } catch {
    return [];
  }
}

function localDateString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function resolveTimeTagRange(tag: TimeTag | undefined, now = new Date()) {
  if (!tag) return null;
  if (tag.mode === "range" && tag.start && tag.end) {
    return { publishedAfter: tag.start, publishedBefore: tag.end };
  }
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(end);
  start.setDate(start.getDate() - Math.max(1, tag.days || 30));
  return { publishedAfter: localDateString(start), publishedBefore: localDateString(end) };
}
