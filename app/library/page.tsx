"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type LibraryBook = {
  id: string;
  externalId: string;
  sourceId: "jjwxc" | "manual";
  title: string;
  author: string;
  url: string;
  source: string;
  status: string;
  meta: string;
  description: string;
  tags: string[];
  userTags: string[];
  fetchedAt: string;
  detailFetchedAt: string;
  favorite: boolean;
  uninterested: boolean;
  liked: boolean;
  details: {
    category: string;
    wordCount: number;
    score: number;
  };
};

type LibraryStats = {
  total: number;
  jjwxc: number;
  manual: number;
  detailed: number;
  favorites: number;
  uninterested: number;
};

type DetailSyncStatus = {
  running: boolean;
  paused: boolean;
  pending: number;
  failed: number;
  completedSinceStart: number;
};

type BookForm = {
  title: string;
  author: string;
  url: string;
  category: string;
  status: string;
  wordCount: string;
  description: string;
  tags: string;
};

const emptyForm: BookForm = {
  title: "",
  author: "",
  url: "",
  category: "",
  status: "",
  wordCount: "",
  description: "",
  tags: "",
};

const dataBase = "http://127.0.0.1:41766";
const pageSize = 50;

async function localDataRequest(path: string, init?: RequestInit) {
  const response = await fetch(`${dataBase}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Miwen-Local": "1",
      ...(init?.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "本地书库操作失败");
  return data;
}

function formatDate(value: string) {
  if (!value) return "尚未拉取";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export default function LibraryManagementPage() {
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [stats, setStats] = useState<LibraryStats>({ total: 0, jjwxc: 0, manual: 0, detailed: 0, favorites: 0, uninterested: 0 });
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [state, setState] = useState("all");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [serviceError, setServiceError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<LibraryBook | "new" | null>(null);
  const [form, setForm] = useState<BookForm>(emptyForm);
  const [importOpen, setImportOpen] = useState(false);
  const [importValue, setImportValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<LibraryBook | null>(null);
  const [busy, setBusy] = useState("");
  const [backgroundSync, setBackgroundSync] = useState(true);
  const [sourcePreferenceSaving, setSourcePreferenceSaving] = useState(false);
  const [detailSync, setDetailSync] = useState<DetailSyncStatus>({ running: false, paused: false, pending: 0, failed: 0, completedSinceStart: 0 });

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        query,
        source,
        state,
        limit: String(pageSize),
        offset: String(page * pageSize),
      });
      const data = await localDataRequest(`/api/library?${params.toString()}`);
      setBooks(data.books || []);
      setStats(data.stats || {});
      setTotal(data.total || 0);
      setServiceError("");
      setSelected(new Set());
    } catch (error) {
      setServiceError(error instanceof Error ? error.message : "无法连接本地书库");
    } finally {
      setLoading(false);
    }
  }, [page, query, source, state]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadLibrary(), query ? 260 : 0);
    return () => window.clearTimeout(timer);
  }, [loadLibrary, query]);

  useEffect(() => {
    localDataRequest("/api/source/jjwxc/preferences")
      .then((data) => {
        if (typeof data.backgroundSync === "boolean") setBackgroundSync(data.backgroundSync);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    const readStatus = () => {
      localDataRequest("/api/source/jjwxc/detail-sync")
        .then((data) => {
          if (active) setDetailSync(data);
        })
        .catch(() => {});
    };
    readStatus();
    const timer = window.setInterval(readStatus, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const selectedJjwxc = useMemo(
    () => books.filter((book) => selected.has(book.id) && book.sourceId === "jjwxc").map((book) => book.id),
    [books, selected],
  );

  function openNewEditor() {
    setForm(emptyForm);
    setEditor("new");
  }

  async function updateBackgroundSync() {
    const next = !backgroundSync;
    setBackgroundSync(next);
    setSourcePreferenceSaving(true);
    try {
      const data = await localDataRequest("/api/source/jjwxc/preferences", {
        method: "POST",
        body: JSON.stringify({ backgroundSync: next }),
      });
      setBackgroundSync(data.backgroundSync !== false);
      setNotice(next ? "已启用后台同步；验证时才会显示晋江浏览器" : "已关闭后台同步");
    } catch (error) {
      setBackgroundSync(!next);
      setNotice(error instanceof Error ? error.message : "无法保存后台同步设置");
    } finally {
      setSourcePreferenceSaving(false);
    }
  }

  function openEditor(book: LibraryBook) {
    setForm({
      title: book.title,
      author: book.author,
      url: book.url,
      category: book.details.category,
      status: book.status === "状态未知" ? "" : book.status,
      wordCount: book.details.wordCount ? String(book.details.wordCount) : "",
      description: book.description,
      tags: book.tags.join("，"),
    });
    setEditor(book);
  }

  async function saveBook(event: FormEvent) {
    event.preventDefault();
    setBusy("save");
    try {
      await localDataRequest("/api/library/save", {
        method: "POST",
        body: JSON.stringify({
          id: editor && editor !== "new" ? editor.id : undefined,
          ...form,
        }),
      });
      setEditor(null);
      setNotice(editor === "new" ? "书目已加入本地书库" : "书目信息已保存");
      await loadLibrary();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存失败");
    } finally {
      setBusy("");
    }
  }

  async function importJjwxc(event: FormEvent) {
    event.preventDefault();
    setBusy("import");
    try {
      await localDataRequest("/api/library/import", {
        method: "POST",
        body: JSON.stringify({ value: importValue }),
      });
      setImportOpen(false);
      setImportValue("");
      setNotice("晋江书目已导入并完成详情拉取");
      await loadLibrary();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导入失败");
      await loadLibrary();
    } finally {
      setBusy("");
    }
  }

  async function refreshBooks(ids: string[]) {
    if (!ids.length) {
      setNotice("请先选择晋江书目；手动书目没有可拉取的数据源");
      return;
    }
    const batch = ids.slice(0, 10);
    setBusy("refresh");
    try {
      const data = await localDataRequest("/api/library/refresh", {
        method: "POST",
        body: JSON.stringify({ ids: batch }),
      });
      const failures = data.errors?.length || 0;
      setNotice(failures
        ? `已更新 ${data.refreshed.length} 本，${failures} 本失败`
        : `已从晋江更新 ${data.refreshed.length} 本书`);
      await loadLibrary();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "拉取更新失败");
    } finally {
      setBusy("");
    }
  }

  async function deleteBook() {
    if (!deleteTarget) return;
    setBusy("delete");
    try {
      await localDataRequest("/api/library/delete", {
        method: "POST",
        body: JSON.stringify({ id: deleteTarget.id, confirm: true }),
      });
      setNotice(`已删除《${deleteTarget.title}》及其本地反馈记录`);
      setDeleteTarget(null);
      await loadLibrary();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除失败");
    } finally {
      setBusy("");
    }
  }

  function toggleSelection(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <main className="library-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="返回觅文首页">
          <span className="brand-mark"><span>觅</span></span>
          <span>觅文</span>
        </Link>
        <nav className="nav-links" aria-label="主导航">
          <Link href="/">发现</Link>
          <Link href="/tags">标签管理</Link>
          <Link className="active" href="/library">本地书库</Link>
        </nav>
        <Link className="tag-manager-back" href="/">返回寻书 <span>→</span></Link>
      </header>

      <section className="library-hero">
        <div>
          <p className="eyebrow">LOCAL SQLITE LIBRARY · 只保存在此电脑</p>
          <h1>整理你的本地书库</h1>
          <p>查看 Agent 已收集的书目，手动补充作品，或从晋江重新拉取公开信息。收藏与“不感兴趣”状态会一同显示。</p>
        </div>
        <div className="library-stats" aria-label="本地书库统计">
          <div><strong>{stats.total}</strong><span>全部书目</span></div>
          <div><strong>{stats.jjwxc}</strong><span>晋江来源</span></div>
          <div><strong>{stats.detailed}</strong><span>已拉取详情</span></div>
          <div><strong>{stats.favorites}</strong><span>已收藏</span></div>
        </div>
      </section>

      <section className="library-content">
        {serviceError && (
          <div className="library-error">
            <strong>暂时无法连接本地书库</strong>
            <span>请确认 start-local.cmd 的窗口仍在运行，然后重试。</span>
            <button type="button" onClick={() => void loadLibrary()}>重新连接</button>
          </div>
        )}

        <div className="library-toolbar">
          <label className="library-search">
            <span>⌕</span>
            <input
              type="search"
              value={query}
              onChange={(event) => { setQuery(event.target.value); setPage(0); }}
              placeholder="搜索书名、作者、标签或晋江编号"
            />
          </label>
          <select value={source} onChange={(event) => { setSource(event.target.value); setPage(0); }} aria-label="来源筛选">
            <option value="all">全部来源</option>
            <option value="jjwxc">晋江文学城</option>
            <option value="manual">手动添加</option>
          </select>
          <select value={state} onChange={(event) => { setState(event.target.value); setPage(0); }} aria-label="状态筛选">
            <option value="all">全部状态</option>
            <option value="unseen">尚未操作</option>
            <option value="favorite">已收藏</option>
            <option value="uninterested">不感兴趣</option>
          </select>
          <button className="library-secondary" type="button" onClick={() => void refreshBooks(selectedJjwxc)} disabled={busy === "refresh"}>
            {busy === "refresh" ? "正在拉取…" : `拉取更新${selected.size ? ` (${selected.size})` : ""}`}
          </button>
          <button
            className={`library-background-toggle ${backgroundSync ? "active" : ""}`}
            type="button"
            onClick={() => void updateBackgroundSync()}
            disabled={sourcePreferenceSaving}
            aria-pressed={backgroundSync}
            title={backgroundSync ? "详情将在后台同步，验证时才显示浏览器" : "同步时会显示晋江浏览器"}
          >
            <i />{detailSync.paused ? "同步暂停" : detailSync.pending ? `后台详情 ${detailSync.pending}` : "后台同步"}
          </button>
          <button className="library-secondary accent" type="button" onClick={() => setImportOpen(true)}>从晋江导入</button>
          <button className="library-primary" type="button" onClick={openNewEditor}>＋ 手动新增</button>
        </div>

        <div className="library-list-head">
          <label>
            <input
              type="checkbox"
              checked={books.length > 0 && books.every((book) => selected.has(book.id))}
              onChange={(event) => setSelected(event.target.checked ? new Set(books.map((book) => book.id)) : new Set())}
            />
            <span>本页全选</span>
          </label>
          <p>显示 {total ? page * pageSize + 1 : 0}–{Math.min((page + 1) * pageSize, total)}，共 {total} 本</p>
        </div>

        <div className={`library-list ${loading ? "loading" : ""}`}>
          {!loading && books.length === 0 && <div className="library-empty">没有找到符合条件的书目。你可以清除筛选，或手动新增一本。</div>}
          {books.map((book) => (
            <article className="library-row" key={book.id}>
              <input
                className="library-check"
                type="checkbox"
                checked={selected.has(book.id)}
                onChange={() => toggleSelection(book.id)}
                aria-label={`选择《${book.title}》`}
              />
              <a className="library-book-mark" href={book.url} target="_blank" rel="noreferrer" title="打开原站">
                <span>{[...book.title][0] || "文"}</span>
                <small>↗</small>
              </a>
              <div className="library-book-main">
                <div className="library-title-line">
                  <a href={book.url} target="_blank" rel="noreferrer"><h2>{book.title}</h2></a>
                  <span className={`library-source ${book.sourceId}`}>{book.source}</span>
                  {book.favorite && <span className="library-state favorite">已收藏</span>}
                  {book.uninterested && <span className="library-state uninterested">不感兴趣</span>}
                  {book.liked && <span className="library-state liked">已赞</span>}
                </div>
                <p className="library-byline">{book.author} · {book.meta} · {book.status}</p>
                <div className="library-tags">
                  {book.tags.slice(0, 6).map((tag) => <span key={tag}>{tag}</span>)}
                  {book.userTags.map((tag) => <span className="user" key={`user-${tag}`}>我的：{tag}</span>)}
                </div>
              </div>
              <div className="library-sync">
                <small>{book.sourceId === "jjwxc" ? "详情更新时间" : "本地修改时间"}</small>
                <strong>{formatDate(book.detailFetchedAt || book.fetchedAt)}</strong>
                <span>{book.sourceId === "jjwxc" ? `ID ${book.externalId}` : "本地条目"}</span>
              </div>
              <div className="library-row-actions">
                {book.sourceId === "jjwxc" && (
                  <button type="button" onClick={() => void refreshBooks([book.id])} disabled={busy === "refresh"}>更新</button>
                )}
                <button type="button" onClick={() => openEditor(book)}>编辑</button>
                <button className="danger" type="button" onClick={() => setDeleteTarget(book)}>删除</button>
              </div>
            </article>
          ))}
        </div>

        {pageCount > 1 && (
          <div className="library-pagination">
            <button type="button" disabled={page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>← 上一页</button>
            <span>第 {page + 1} / {pageCount} 页</span>
            <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage((value) => value + 1)}>下一页 →</button>
          </div>
        )}
      </section>

      {editor && (
        <div className="library-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setEditor(null);
        }}>
          <section className="library-modal" role="dialog" aria-modal="true" aria-labelledby="book-editor-title">
            <div className="library-modal-head">
              <div><small>{editor === "new" ? "ADD LOCAL RECORD" : "EDIT RECORD"}</small><h2 id="book-editor-title">{editor === "new" ? "手动新增书目" : "编辑书目信息"}</h2></div>
              <button type="button" onClick={() => setEditor(null)} aria-label="关闭">×</button>
            </div>
            <form className="library-form" onSubmit={saveBook}>
              <label><span>书名 *</span><input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
              <label><span>作者 *</span><input required value={form.author} onChange={(event) => setForm({ ...form, author: event.target.value })} /></label>
              <label className="full"><span>原站链接 *</span><input required type="url" placeholder="https://…" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} /></label>
              <label><span>分类</span><input placeholder="例如：原创-无CP-幻想未来-科幻" value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label>
              <label><span>状态</span><input placeholder="连载 / 完结" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })} /></label>
              <label><span>字数</span><input inputMode="numeric" placeholder="例如：926918" value={form.wordCount} onChange={(event) => setForm({ ...form, wordCount: event.target.value })} /></label>
              <label className="full"><span>标签</span><input placeholder="用逗号分隔，例如：无CP，女主，科幻" value={form.tags} onChange={(event) => setForm({ ...form, tags: event.target.value })} /></label>
              <label className="full"><span>简介 / 文案</span><textarea rows={7} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
              <div className="library-form-actions">
                <button type="button" onClick={() => setEditor(null)}>取消</button>
                <button className="library-primary" type="submit" disabled={busy === "save"}>{busy === "save" ? "正在保存…" : "保存书目"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {importOpen && (
        <div className="library-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setImportOpen(false);
        }}>
          <section className="library-modal compact" role="dialog" aria-modal="true" aria-labelledby="import-title">
            <div className="library-modal-head">
              <div><small>IMPORT FROM JJWXC</small><h2 id="import-title">从晋江导入一本书</h2></div>
              <button type="button" onClick={() => setImportOpen(false)} aria-label="关闭">×</button>
            </div>
            <form className="library-import-form" onSubmit={importJjwxc}>
              <p>输入作品页链接或纯数字作品编号。导入时会打开专用浏览器并拉取文案、字数、收藏数等详情。</p>
              <input required autoFocus placeholder="https://www.jjwxc.net/onebook.php?novelid=… 或 8740246" value={importValue} onChange={(event) => setImportValue(event.target.value)} />
              <div className="library-form-actions">
                <button type="button" onClick={() => setImportOpen(false)}>取消</button>
                <button className="library-primary" type="submit" disabled={busy === "import"}>{busy === "import" ? "正在导入…" : "导入并拉取详情"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {deleteTarget && (
        <div className="library-modal-backdrop">
          <section className="library-modal delete-confirm" role="alertdialog" aria-modal="true" aria-labelledby="delete-title">
            <span className="delete-symbol">×</span>
            <small>DELETE LOCAL RECORD</small>
            <h2 id="delete-title">确认删除《{deleteTarget.title}》？</h2>
            <p>该书目的本地详情、收藏和“不感兴趣”等反馈记录会一起删除。这个操作无法撤销。</p>
            <div className="library-form-actions">
              <button type="button" onClick={() => setDeleteTarget(null)}>保留书目</button>
              <button className="library-delete-button" type="button" onClick={() => void deleteBook()} disabled={busy === "delete"}>{busy === "delete" ? "正在删除…" : "确认删除"}</button>
            </div>
          </section>
        </div>
      )}

      {notice && <div className="toast">{notice}</div>}
    </main>
  );
}
