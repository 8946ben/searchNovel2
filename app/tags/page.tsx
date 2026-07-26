"use client";

import { type FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CUSTOM_TIME_TAGS_STORAGE_KEY,
  coreTagGroups,
  coreTagNames,
  DEFAULT_PINNED_TAGS,
  DEFAULT_VISIBLE_CORE_TAGS,
  FAVORITE_COUNT_FILTER_TAGS,
  PINNED_TAGS_STORAGE_KEY,
  platformTagGroups,
  platformTags,
  readCustomTimeTags,
  readPinnedTags,
  readVisibleCoreTags,
  TIME_PRESET_TAGS,
  VISIBLE_CORE_TAGS_STORAGE_KEY,
  WORD_COUNT_FILTER_TAGS,
  type CoreTagGroup,
  type CoreTagVisibility,
  type TimeTag,
} from "@/lib/tagCatalog";

export default function TagManagementPage() {
  const [query, setQuery] = useState("");
  const [pinnedTags, setPinnedTags] = useState<string[]>(DEFAULT_PINNED_TAGS);
  const [visibleCoreTags, setVisibleCoreTags] = useState<CoreTagVisibility>(DEFAULT_VISIBLE_CORE_TAGS);
  const [customTimeTags, setCustomTimeTags] = useState<TimeTag[]>([]);
  const [timeDraft, setTimeDraft] = useState({ label: "", start: "", end: "" });
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPinnedTags(readPinnedTags());
      setVisibleCoreTags(readVisibleCoreTags());
      setCustomTimeTags(readCustomTimeTags());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const visibleGroups = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("zh-CN");
    if (!needle) return platformTagGroups;
    return platformTagGroups.map((group) => ({
      ...group,
      tags: group.tags.filter((tag) => tag.name.toLocaleLowerCase("zh-CN").includes(needle)),
    }));
  }, [query]);

  function togglePinned(tag: string) {
    setPinnedTags((current) => {
      const exists = current.includes(tag);
      const next = exists ? current.filter((item) => item !== tag) : [...current, tag];
      localStorage.setItem(PINNED_TAGS_STORAGE_KEY, JSON.stringify(next));
      setNotice(exists ? `已从首页取消固定“${tag}”` : `已将“${tag}”固定到首页`);
      return next;
    });
  }

  function toggleCoreTag(groupKey: CoreTagGroup["key"], tag: string) {
    setVisibleCoreTags((current) => {
      const visible = current[groupKey].includes(tag);
      const next = {
        ...current,
        [groupKey]: visible
          ? current[groupKey].filter((item) => item !== tag)
          : [...current[groupKey], tag],
      };
      localStorage.setItem(VISIBLE_CORE_TAGS_STORAGE_KEY, JSON.stringify(next));
      setNotice(visible ? `已从首页隐藏“${tag}”` : `已在首页显示“${tag}”`);
      return next;
    });
  }

  function saveTimeTags(next: TimeTag[]) {
    setCustomTimeTags(next);
    localStorage.setItem(CUSTOM_TIME_TAGS_STORAGE_KEY, JSON.stringify(next));
  }

  function addTimeTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!timeDraft.start || !timeDraft.end) {
      setNotice("请选择开始和结束日期");
      return;
    }
    if (timeDraft.start > timeDraft.end) {
      setNotice("开始日期不能晚于结束日期");
      return;
    }
    if (customTimeTags.some((tag) => tag.start === timeDraft.start && tag.end === timeDraft.end)) {
      setNotice("这个时间区间已经存在");
      return;
    }
    const fallbackLabel = `${timeDraft.start} 至 ${timeDraft.end}`;
    const nextTag: TimeTag = {
      id: `custom-time-${window.crypto?.randomUUID?.() || Date.now()}`,
      label: timeDraft.label.trim().slice(0, 30) || fallbackLabel,
      mode: "range",
      start: timeDraft.start,
      end: timeDraft.end,
    };
    saveTimeTags([...customTimeTags, nextTag]);
    setTimeDraft({ label: "", start: "", end: "" });
    setNotice(`已创建时间标签“${nextTag.label}”`);
  }

  function removeTimeTag(id: string) {
    const target = customTimeTags.find((tag) => tag.id === id);
    saveTimeTags(customTimeTags.filter((tag) => tag.id !== id));
    if (target) setNotice(`已删除时间标签“${target.label}”`);
  }

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return (
    <main className="tag-manager-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="返回觅文首页">
          <span className="brand-mark"><span>觅</span></span>
          <span>觅文</span>
        </Link>
        <nav className="nav-links" aria-label="主导航">
          <Link href="/">发现</Link>
          <Link className="active" href="/tags">标签管理</Link>
          <Link href="/library">本地书库</Link>
        </nav>
        <Link className="tag-manager-back" href="/">完成设置 <span>→</span></Link>
      </header>

      <section className="tag-manager-hero">
        <div>
          <p className="eyebrow">JJWXC TAG LIBRARY · 本地快照</p>
          <h1>把庞大的标签库，<br />整理成你的寻书地图。</h1>
          <p>基础筛选、发表时间、字数与收藏数共同组成首页寻书条件。你可以逐项控制基础标签是否显示，也可以创建自定义时间区间和固定作品标签。</p>
        </div>
        <div className="tag-stats" aria-label="标签统计">
          <div><strong>{platformTags.length}</strong><span>个晋江作品标签</span></div>
          <div><strong>{pinnedTags.length}</strong><span>个已固定标签</span></div>
          <div><strong>{coreTagGroups.length + 3}</strong><span>组首页筛选</span></div>
        </div>
      </section>

      <section className="tag-manager-content">
        <div className="tag-manager-toolbar">
          <label className="tag-search">
            <span>⌕</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索标签，例如：末世、群像、克苏鲁"
            />
            {query && <button type="button" onClick={() => setQuery("")}>清除</button>}
          </label>
          <p><span className="pin-example">★</span> 点击标签即可控制它是否出现在首页</p>
        </div>

        <section className="tag-library-section core-filter-section">
          <div className="tag-library-heading">
            <div>
              <span className="section-index">01</span>
              <h2>首页基础筛选</h2>
            </div>
            <p>逐项选择哪些基础标签显示在首页；“不限”由系统自动保留。首页选中后按分组硬筛选：组间为“且”，同组多选为“或”。</p>
          </div>
          <div className="core-filter-grid">
            {coreTagGroups.map((group) => (
              <article key={group.key}>
                <h3>{group.label}</h3>
                <div className="manager-tag-cloud">
                  {group.tags.map((tag) => {
                    if (tag === "不限") return <span className="neutral" key={tag}>{tag}</span>;
                    const visible = visibleCoreTags[group.key].includes(tag);
                    return (
                      <button
                        className={visible ? "pinned" : ""}
                        type="button"
                        key={tag}
                        onClick={() => toggleCoreTag(group.key, tag)}
                        aria-pressed={visible}
                        title={visible ? "从首页隐藏" : "显示在首页"}
                      >
                        <span>{visible ? "★" : "☆"}</span>{tag}
                      </button>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="tag-library-section time-tag-section" id="time-tags">
          <div className="tag-library-heading">
            <div>
              <span className="section-index">02</span>
              <h2>发表时间标签</h2>
            </div>
            <p>预设标签始终可用；自定义区间会自动出现在首页。</p>
          </div>
          <div className="time-tag-layout">
            <article className="time-preset-card">
              <h3>常用时间范围</h3>
              <div className="manager-tag-cloud">
                {TIME_PRESET_TAGS.map((tag) => <span className="time-preset" key={tag.id}>◷ {tag.label}</span>)}
              </div>
              <p>“最近”以点击寻书当天为基准动态计算。</p>
            </article>
            <form className="time-tag-form" onSubmit={addTimeTag}>
              <div className="time-form-heading"><h3>创建自定义区间</h3><span>日期包含首尾两天</span></div>
              <label><span>标签名称</span><input value={timeDraft.label} onChange={(event) => setTimeDraft({ ...timeDraft, label: event.target.value })} maxLength={30} placeholder="例如：2024 年新文（可选）" /></label>
              <div className="time-range-inputs">
                <label><span>开始日期</span><input required type="date" value={timeDraft.start} max={timeDraft.end || undefined} onChange={(event) => setTimeDraft({ ...timeDraft, start: event.target.value })} /></label>
                <i>至</i>
                <label><span>结束日期</span><input required type="date" value={timeDraft.end} min={timeDraft.start || undefined} onChange={(event) => setTimeDraft({ ...timeDraft, end: event.target.value })} /></label>
              </div>
              <button type="submit">＋ 创建时间标签</button>
            </form>
          </div>
          {customTimeTags.length > 0 && (
            <div className="custom-time-list">
              <h3>我的时间标签 <small>{customTimeTags.length} 个</small></h3>
              <div>
                {customTimeTags.map((tag) => (
                  <article key={tag.id}>
                    <span>◷</span>
                    <div><strong>{tag.label}</strong><small>{tag.start} 至 {tag.end}</small></div>
                    <button type="button" onClick={() => removeTimeTag(tag.id)} aria-label={`删除时间标签${tag.label}`}>删除</button>
                  </article>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="tag-library-section numeric-filter-section" id="numeric-filters">
          <div className="tag-library-heading">
            <div>
              <span className="section-index">03</span>
              <h2>字数与收藏数筛选标签</h2>
            </div>
            <p>这些内置单选条件会直接参与本地数据库筛选。</p>
          </div>
          <div className="numeric-filter-layout">
            <article className="numeric-filter-card">
              <h3>最低字数</h3>
              <div className="manager-tag-cloud">
                {WORD_COUNT_FILTER_TAGS.map((tag) => <span className="time-preset" key={tag.id}>● {tag.label}</span>)}
              </div>
              <p>依据书目列表或详情中的全文字数判断；字数为 0 或尚未同步的书不会通过最低字数筛选。</p>
            </article>
            <article className="numeric-filter-card">
              <h3>最低收藏数</h3>
              <div className="manager-tag-cloud">
                {FAVORITE_COUNT_FILTER_TAGS.map((tag) => <span className="time-preset" key={tag.id}>● {tag.label}</span>)}
              </div>
              <p>收藏数来自作品详情；尚未拉取详情的书不会被误判为符合条件。</p>
            </article>
          </div>
        </section>

        {visibleGroups.map((group, groupIndex) => (
          <section className="tag-library-section" key={group.key}>
            <div className="tag-library-heading">
              <div>
                <span className="section-index">0{groupIndex + 4}</span>
                <h2>{group.label}</h2>
              </div>
              <p>{group.description} · {group.tags.length} 个</p>
            </div>
            {group.tags.length ? (
              <div className="manager-tag-cloud">
                {group.tags.map((tag) => {
                  const pinned = pinnedTags.includes(tag.name);
                  const alreadyCore = coreTagNames.has(tag.name);
                  return (
                    <button
                      className={alreadyCore ? "core-duplicate" : pinned ? "pinned" : ""}
                      type="button"
                      key={tag.id}
                      onClick={() => togglePinned(tag.name)}
                      aria-pressed={alreadyCore || pinned}
                      disabled={alreadyCore}
                      title={alreadyCore ? "已在首页基础筛选中" : pinned ? "从首页取消固定" : "固定到首页"}
                    >
                      <span>{alreadyCore ? "◆" : pinned ? "★" : "☆"}</span>{tag.name}{alreadyCore && <small>基础</small>}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="tag-empty">这一组没有匹配“{query}”的标签。</p>
            )}
          </section>
        ))}
      </section>

      {notice && <div className="toast"><span>✓</span>{notice}</div>}
    </main>
  );
}
