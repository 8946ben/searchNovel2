"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { NovelNetwork } from "./NovelNetwork";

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
};

type Message = { role: "assistant" | "user"; content: string };
type Feedback = "up" | "down";

const tagGroups = [
  { label: "关系", tags: ["无CP / 百合", "双女主", "群像", "感情线少"] },
  { label: "视角", tags: ["女主视角", "成长型主角", "非典型英雄"] },
  { label: "世界", tags: ["玄幻 / 科幻", "末世", "星际", "克苏鲁"] },
  { label: "体验", tags: ["冒险", "剧情流", "轻松", "高燃", "慢热"] },
];

const books: Book[] = [
  {
    id: "echoes",
    title: "荒原回响",
    author: "栖川",
    source: "晋江文学城",
    sourceTone: "jj",
    meta: "42.8 万字",
    status: "已完结",
    baseMatch: 91,
    tags: ["无CP / 百合", "女主视角", "玄幻 / 科幻", "冒险", "剧情流"],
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
    tags: ["无CP / 百合", "女主视角", "玄幻 / 科幻", "冒险", "星际", "成长型主角"],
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
    tags: ["双女主", "女主视角", "玄幻 / 科幻", "冒险", "星际", "轻松"],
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
    tags: ["无CP / 百合", "女主视角", "玄幻 / 科幻", "冒险", "克苏鲁", "慢热"],
    description:
      "夜班邮差每天把无法投递的信送进浓雾。第七封信把她引向城市不存在的十三层，也让她发现每一位收件人都与自己的过去有关。",
    reason: "女性单视角与规则怪谈很匹配，但开篇铺垫偏慢；Agent 因你曾跳过两本慢热作品而略微降低排序。",
    cover: "cover-mist",
    mark: "雾",
    url: "https://www.jjwxc.net/",
  },
];

const initialTags = ["无CP / 百合", "女主视角", "玄幻 / 科幻", "冒险"];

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

export default function Home() {
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set(initialTags));
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [customTags, setCustomTags] = useState<Record<string, string[]>>({});
  const [activeTagger, setActiveTagger] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchRun, setSearchRun] = useState(1);
  const [resultLimit, setResultLimit] = useState(3);
  const [sort, setSort] = useState("match");
  const [viewMode, setViewMode] = useState<"list" | "network">("network");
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

  useEffect(() => {
    try {
      const savedFavs = localStorage.getItem("miwen-favorites");
      const savedFeedback = localStorage.getItem("miwen-feedback");
      const savedTags = localStorage.getItem("miwen-custom-tags");
      const savedArchived = localStorage.getItem("miwen-archived-recommendations");
      const savedView = localStorage.getItem("miwen-result-view");
      const savedConfig = sessionStorage.getItem("miwen-agent-config");
      if (savedFavs) setFavorites(new Set(JSON.parse(savedFavs)));
      if (savedFeedback) setFeedback(JSON.parse(savedFeedback));
      if (savedTags) setCustomTags(JSON.parse(savedTags));
      if (savedArchived) setArchivedRecommendations(JSON.parse(savedArchived));
      if (savedView === "list" || savedView === "network") setViewMode(savedView);
      if (savedConfig) setConfig({ ...defaultConfig, ...JSON.parse(savedConfig), apiKey: "" });
    } catch {
      // Keep the app usable when storage is unavailable.
    }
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
    chatEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, agentThinking]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const rankedBooks = useMemo(() => {
    const copy = books.filter((book) => !archivedRecommendations[book.id]).map((book) => ({
      ...book,
      match: scoreFor(book, selectedTags, feedback[book.id], favorites.has(book.id)),
    }));
    if (sort === "match") copy.sort((a, b) => b.match - a.match);
    if (sort === "length") copy.sort((a, b) => Number.parseFloat(a.meta) - Number.parseFloat(b.meta));
    return copy;
  }, [selectedTags, feedback, favorites, archivedRecommendations, sort, searchRun]);

  const profileTags = useMemo(() => {
    const learned = Object.values(customTags).flat();
    return Array.from(new Set(["女性成长", "世界探索", "弱感情线", ...learned])).slice(0, 6);
  }, [customTags]);

  function toggleTag(tag: string) {
    setSelectedTags((current) => {
      const next = new Set(current);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }

  function runSearch() {
    setSearching(true);
    setResultLimit(3);
    window.setTimeout(() => {
      setSearchRun((value) => value + 1);
      setSearching(false);
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: `已按 ${selectedTags.size} 个意图标签重新评估。我优先保留“主动探索”的女主，并降低感情线喧宾夺主的结果。前 3 本的差异主要在节奏和关系浓度。`,
        },
      ]);
      setToast("Agent 已完成新一轮评估");
    }, 900);
  }

  function toggleFavorite(id: string) {
    setFavorites((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
        setToast("已从书架移除");
      } else {
        next.add(id);
        setToast("已加入书架，并记入长期偏好");
      }
      return next;
    });
  }

  function archiveRecommendation(id: string, destination: "favorite" | "uninterested") {
    setArchivedRecommendations((current) => ({ ...current, [id]: destination }));
    if (destination === "favorite") {
      setFavorites((current) => new Set([...current, id]));
      setToast("已收入收藏，之后的推荐会跳过这本书");
    } else {
      setFeedback((current) => ({ ...current, [id]: "down" }));
      setToast("已标记不感兴趣，之后不再推荐");
    }
  }

  function restoreArchivedRecommendations() {
    setArchivedRecommendations({});
    setToast("已恢复隐藏的推荐节点");
  }

  function giveFeedback(id: string, value: Feedback) {
    setFeedback((current) => {
      const next = { ...current };
      if (next[id] === value) delete next[id];
      else next[id] = value;
      return next;
    });
    setToast(value === "up" ? "已记住：想看更多相似作品" : "已记住：减少这类推荐");
  }

  function addCustomTag(id: string, preset?: string) {
    const value = (preset ?? tagDraft).trim();
    if (!value) return;
    setCustomTags((current) => ({
      ...current,
      [id]: Array.from(new Set([...(current[id] ?? []), value])),
    }));
    setTagDraft("");
    setToast(`已将“${value}”加入你的偏好词典`);
  }

  async function sendAgent() {
    const query = agentInput.trim();
    if (!query || agentThinking) return;
    setAgentInput("");
    const nextMessages: Message[] = [...messages, { role: "user", content: query }];
    setMessages(nextMessages);
    setAgentThinking(true);

    const detected = tagGroups.flatMap((group) => group.tags).filter((tag) => query.includes(tag.replace(" / ", "")) || query.includes(tag.split(" / ")[0]));
    if (detected.length) {
      setSelectedTags((current) => new Set([...current, ...detected]));
    }

    try {
      if (config.provider !== "local" && config.apiKey) {
        const response = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            config,
            messages: nextMessages.slice(-8),
            context: {
              selectedTags: [...selectedTags],
              profileTags,
              favorites: [...favorites],
              feedback,
            },
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "模型响应失败");
        setMessages((current) => [...current, { role: "assistant", content: data.content }]);
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 760));
        let reply = "收到。我会把这句话作为本次意图，而不是永久偏好。";
        if (/节奏|快|爽/.test(query)) reply = "明白，这一轮提高剧情推进和高燃标签的权重，降低慢热作品。你仍然可以在结果卡片上撤销这次判断。";
        else if (/感情|百合|cp|CP/.test(query)) reply = "我会把关系浓度单独评估：保留自然发展的双女主关系，过滤以恋爱拉扯替代冒险主线的作品。";
        else if (/世界观|设定|科幻|玄幻/.test(query)) reply = "好的，我会优先考虑设定能推动剧情、并且逐步揭示世界规则的作品，不只看平台标签是否写了“科幻/玄幻”。";
        else if (/不要|排除|不喜欢/.test(query)) reply = "已作为负向条件记录在本次搜索中。我不会直接写入长期偏好，除非你在结果上再次点“少推荐”。";
        setMessages((current) => [...current, { role: "assistant", content: reply }]);
      }
    } catch (error) {
      setMessages((current) => [
        ...current,
        { role: "assistant", content: `外部模型暂时未能完成分析：${error instanceof Error ? error.message : "未知错误"}。你可以检查设置，当前标签搜索仍可继续使用。` },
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
          <button type="button" onClick={() => setMemoryOpen(true)}>偏好</button>
        </nav>
        <button className="agent-status" type="button" onClick={() => setSettingsOpen(true)}>
          <span className="status-dot" />
          <span><small>寻书 Agent</small>{config.provider === "local" ? "本地演示" : config.model}</span>
          <span className="chevron">⌄</span>
        </button>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="eyebrow"><Spark small /> 让喜好成为你的寻书线索</p>
          <h1>这次，想进入<br />怎样的故事？</h1>
          <p className="hero-lede">组合标签，也可以直接说给 Agent 听。它会跨站整理线索，并说明每一本为什么适合你。</p>
          <div className="trust-row">
            <span><b>4</b> 个小说来源</span><i />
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
            <button className="clear-button" type="button" onClick={() => setSelectedTags(new Set())}>清空</button>
          </div>

          <div className="tag-groups">
            {tagGroups.map((group) => (
              <div className="tag-group" key={group.label}>
                <span className="tag-label">{group.label}</span>
                <div className="tag-list">
                  {group.tags.map((tag) => {
                    const active = selectedTags.has(tag);
                    return (
                      <button className={`tag ${active ? "selected" : ""}`} type="button" key={tag} onClick={() => toggleTag(tag)} aria-pressed={active}>
                        {active && <span>✓</span>}{tag}{!active && <span className="plus">＋</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="query-footer">
            <p>已组合 <strong>{selectedTags.size}</strong> 个标签</p>
            <button className="primary-button" type="button" onClick={runSearch} disabled={searching || selectedTags.size === 0}>
              <Spark small /> {searching ? "正在分析站点与偏好…" : "让 Agent 寻书"}<span>→</span>
            </button>
          </div>
        </div>
      </section>

      <section className="content-grid">
        <div className="results-column" id="results">
          <div className="section-heading">
            <div>
              <p className="eyebrow muted">本轮结果 · 演示书目</p>
              <h2>Agent 为你挑出的故事</h2>
              <p>综合标签、书架与最近反馈排序，共发现 <b>128</b> 条候选线索</p>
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
            <NovelNetwork books={rankedBooks} selectedTags={selectedTags} onArchive={archiveRecommendation} onRestore={restoreArchivedRecommendations} />
          ) : <>
          <div className="book-list">
            {rankedBooks.slice(0, resultLimit).map((book, index) => (
              <article className={`book-card ${feedback[book.id] === "down" ? "deprioritized" : ""}`} key={book.id}>
                <div className={`book-cover ${book.cover}`} aria-label={`${book.title}封面占位图`}>
                  <span className="cover-index">0{index + 1}</span>
                  <strong>{book.mark}</strong>
                  <small>{book.title}</small>
                </div>
                <div className="book-main">
                  <div className="book-topline">
                    <span className={`source ${book.sourceTone}`}>{book.source}</span>
                    <span>{book.status}</span><span>·</span><span>{book.meta}</span>
                  </div>
                  <div className="book-title-row">
                    <div>
                      <h3>{book.title}</h3>
                      <p>作者 · {book.author}</p>
                    </div>
                    <div className="match-score"><strong>{book.match}%</strong><span>与你匹配</span></div>
                  </div>
                  <p className="book-description">{book.description}</p>
                  <div className="book-tags">
                    {book.tags.slice(0, 5).map((tag) => <span className={selectedTags.has(tag) ? "hit" : ""} key={tag}>{tag}</span>)}
                    {(customTags[book.id] ?? []).map((tag) => <span className="personal" key={tag}>◌ {tag}</span>)}
                  </div>
                  <div className="agent-reason">
                    <div className="reason-icon"><Spark small /></div>
                    <p><strong>Agent 推荐理由</strong>{book.reason}</p>
                  </div>
                  <div className="book-actions">
                    <a className="origin-link" href={book.url} target="_blank" rel="noreferrer">去原站看看 <span>↗</span></a>
                    <div className="feedback-actions" aria-label="推荐反馈">
                      <button className={feedback[book.id] === "up" ? "active" : ""} type="button" onClick={() => giveFeedback(book.id, "up")} title="想看更多相似作品">♡ <span>更想看</span></button>
                      <button className={feedback[book.id] === "down" ? "active down" : ""} type="button" onClick={() => giveFeedback(book.id, "down")} title="减少此类推荐">− <span>少推荐</span></button>
                      <button className={activeTagger === book.id ? "active" : ""} type="button" onClick={() => setActiveTagger(activeTagger === book.id ? null : book.id)} title="给这本书添加个人标签"># <span>打标签</span></button>
                      <button className={`save-button ${favorites.has(book.id) ? "saved" : ""}`} type="button" onClick={() => toggleFavorite(book.id)} title="加入书架">{favorites.has(book.id) ? "★" : "☆"}</button>
                    </div>
                  </div>
                  {activeTagger === book.id && (
                    <div className="tag-editor">
                      <div className="quick-tags">
                        {["世界观扎实", "女主很强", "节奏舒服"].map((tag) => <button type="button" key={tag} onClick={() => addCustomTag(book.id, tag)}>＋ {tag}</button>)}
                      </div>
                      <div className="custom-tag-input">
                        <input value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} onKeyDown={(event) => event.key === "Enter" && addCustomTag(book.id)} placeholder="写一个只有你看得懂的标签" />
                        <button type="button" onClick={() => addCustomTag(book.id)}>添加</button>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
          {resultLimit < rankedBooks.length ? (
            <button className="load-more" type="button" onClick={() => setResultLimit(4)}>再看一条不同方向的推荐 <span>↓</span></button>
          ) : (
            <p className="end-note">这轮演示结果已经到底了。调整标签或告诉 Agent 新条件，可以得到另一组排序。</p>
          )}
          </>}
        </div>

        <aside className="agent-panel">
          <div className="agent-panel-head">
            <div className="agent-avatar"><Spark /></div>
            <div><h2>微澜 <span>Agent</span></h2><p><span className="status-dot" />正在理解你的阅读意图</p></div>
            <button type="button" onClick={() => setSettingsOpen(true)} aria-label="打开 Agent 设置">⚙</button>
          </div>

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
                <p>{message.content}</p>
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
        </aside>
      </section>

      <footer>
        <a className="brand footer-brand" href="#top"><span className="brand-mark"><span>觅</span></span><span>觅文</span></a>
        <p>让每一次选择，都把你带向更合心意的故事。</p>
        <span>当前为交互原型 · 书目与匹配分为演示数据</span>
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
              <div><span className="memory-symbol session">◌</span><div><strong>本次意图</strong><p>{[...selectedTags].join("、") || "尚未选择标签"}</p></div><button type="button" onClick={() => { setSelectedTags(new Set()); setToast("已清空本次意图"); }}>清空</button></div>
              <div><span className="memory-symbol negative">−</span><div><strong>减少推荐</strong><p>男主中心、纯恋爱拉扯、长期不推进的慢热开篇</p></div><button type="button" onClick={() => setToast("已保留当前排除项")}>管理</button></div>
              <div><span className="memory-symbol archived">↘</span><div><strong>已归档推荐</strong><p>{Object.keys(archivedRecommendations).length ? `${Object.keys(archivedRecommendations).length} 本书已通过拖拽退出推荐流` : "还没有通过拖拽隐藏的书"}</p></div><button type="button" disabled={!Object.keys(archivedRecommendations).length} onClick={restoreArchivedRecommendations}>恢复</button></div>
            </div>
            <button className="primary-button compact full-width" type="button" onClick={() => setMemoryOpen(false)}>知道了</button>
          </section>
        </div>
      )}

      {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    </main>
  );
}
