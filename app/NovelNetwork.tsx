"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type NetworkBook = {
  id: string;
  title: string;
  author: string;
  source: string;
  sourceTone: string;
  meta: string;
  status: string;
  tags: string[];
  description: string;
  reason: string;
  url: string;
  match: number;
};

type Position = { x: number; y: number };
type Destination = "favorite" | "uninterested";

const initialPositions: Record<string, Position> = {
  echoes: { x: 18, y: 20 },
  "star-salvager": { x: 69, y: 17 },
  "deep-space-garden": { x: 20, y: 52 },
  "mist-city": { x: 69, y: 49 },
};

const fallbackPositions: Position[] = [
  { x: 20, y: 20 }, { x: 70, y: 20 }, { x: 20, y: 52 }, { x: 70, y: 50 },
];

export function NovelNetwork({
  books,
  selectedTags,
  onArchive,
  onRestore,
}: {
  books: NetworkBook[];
  selectedTags: Set<string>;
  onArchive: (id: string, destination: Destination) => void;
  onRestore: () => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number; moved: boolean } | null>(null);
  const suppressClick = useRef<string | null>(null);
  const [positions, setPositions] = useState<Record<string, Position>>(() => Object.fromEntries(books.map((book, index) => [book.id, initialPositions[book.id] ?? fallbackPositions[index % fallbackPositions.length]])));
  const [canvasSize, setCanvasSize] = useState({ width: 900, height: 650 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDrop, setActiveDrop] = useState<Destination | null>(null);
  const [exiting, setExiting] = useState<Record<string, Destination>>({});

  useEffect(() => {
    setPositions((current) => {
      const next = { ...current };
      books.forEach((book, index) => {
        if (!next[book.id]) next[book.id] = initialPositions[book.id] ?? fallbackPositions[index % fallbackPositions.length];
      });
      return next;
    });
    if (selectedId && !books.some((book) => book.id === selectedId)) setSelectedId(null);
  }, [books, selectedId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      setCanvasSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const selectedBook = books.find((book) => book.id === selectedId) ?? null;
  const visibleEdges = useMemo(() => books.filter((book) => !exiting[book.id]), [books, exiting]);

  function pointerPosition(event: React.PointerEvent, id: string) {
    const canvas = canvasRef.current;
    const drag = dragRef.current;
    if (!canvas || !drag || drag.id !== id) return null;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(8, Math.min(92, ((event.clientX - rect.left - drag.offsetX) / rect.width) * 100));
    const y = Math.max(8, Math.min(88, ((event.clientY - rect.top - drag.offsetY) / rect.height) * 100));
    return { x, y };
  }

  function onPointerDown(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    const nodeRect = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      id,
      offsetX: event.clientX - (nodeRect.left + nodeRect.width / 2),
      offsetY: event.clientY - (nodeRect.top + nodeRect.height / 2),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    const next = pointerPosition(event, id);
    if (!next || !dragRef.current) return;
    dragRef.current.moved = true;
    setPositions((current) => ({ ...current, [id]: next }));
    setActiveDrop(next.y >= 76 ? (next.x < 50 ? "favorite" : "uninterested") : null);
  }

  function finishDrag(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    const next = pointerPosition(event, id) ?? positions[id];
    const moved = dragRef.current?.moved;
    dragRef.current = null;
    if (moved) suppressClick.current = id;
    const destination = next?.y >= 76 ? (next.x < 50 ? "favorite" : "uninterested") : null;
    setActiveDrop(null);
    if (!destination) return;
    setExiting((current) => ({ ...current, [id]: destination }));
    window.setTimeout(() => {
      onArchive(id, destination);
      setExiting((current) => {
        const nextExiting = { ...current };
        delete nextExiting[id];
        return nextExiting;
      });
      if (selectedId === id) setSelectedId(null);
    }, 320);
  }

  function selectNode(id: string) {
    if (suppressClick.current === id) {
      suppressClick.current = null;
      return;
    }
    setSelectedId(id);
  }

  function edgeStyle(position: Position) {
    const core = { x: 50, y: 38 };
    const startX = (core.x / 100) * canvasSize.width;
    const startY = (core.y / 100) * canvasSize.height;
    const endX = (position.x / 100) * canvasSize.width;
    const endY = (position.y / 100) * canvasSize.height;
    const width = Math.hypot(endX - startX, endY - startY);
    const angle = Math.atan2(endY - startY, endX - startX) * (180 / Math.PI);
    return { left: startX, top: startY, width, transform: `rotate(${angle}deg)` };
  }

  if (!books.length) {
    return (
      <div className="network-empty">
        <span>✦</span>
        <h3>这一轮的节点都已归档</h3>
        <p>收藏与不感兴趣的选择已经记住，刷新页面也不会重新推送。</p>
        <button type="button" onClick={onRestore}>恢复本轮隐藏节点</button>
      </div>
    );
  }

  return (
    <div className={`network-shell ${selectedBook ? "detail-open" : ""}`}>
      <div className="network-toolbar">
        <span><i /> 节点越近，和本轮偏好越相似</span>
        <span>拖动书籍节点到底部完成归档</span>
      </div>
      <div className="network-canvas" ref={canvasRef}>
        <div className="network-grid" />
        {visibleEdges.map((book) => (
          <span className="network-edge" style={edgeStyle(positions[book.id] ?? initialPositions[book.id] ?? fallbackPositions[0])} key={`edge-${book.id}`} />
        ))}

        <div className="preference-core" style={{ left: "50%", top: "38%" }}>
          <span className="core-pulse" />
          <small>本轮偏好</small>
          <strong>{[...selectedTags].slice(0, 2).join(" · ") || "自由探索"}</strong>
          <em>{books.length} 条关联线索</em>
        </div>

        <span className="orbit-tag orbit-one">女性视角</span>
        <span className="orbit-tag orbit-two">世界探索</span>
        <span className="orbit-tag orbit-three">弱感情线</span>

        {books.map((book) => {
          const position = positions[book.id] ?? initialPositions[book.id] ?? fallbackPositions[0];
          const matched = book.tags.filter((tag) => selectedTags.has(tag)).length;
          return (
            <button
              className={`novel-node ${book.sourceTone} ${selectedId === book.id ? "selected" : ""} ${exiting[book.id] ? `exit-${exiting[book.id]}` : ""}`}
              style={{ left: `${position.x}%`, top: `${position.y}%` }}
              key={book.id}
              type="button"
              onPointerDown={(event) => onPointerDown(event, book.id)}
              onPointerMove={(event) => onPointerMove(event, book.id)}
              onPointerUp={(event) => finishDrag(event, book.id)}
              onPointerCancel={(event) => finishDrag(event, book.id)}
              onClick={() => selectNode(book.id)}
              aria-label={`${book.title}，作者${book.author}，匹配度${book.match}%`}
            >
              <span className="node-score">{book.match}%</span>
              <small>{book.source}</small>
              <strong>{book.title}</strong>
              <em>{book.author}</em>
              <span className="node-match">命中 {matched} 个标签</span>
            </button>
          );
        })}

        <div className="drop-zones" aria-hidden="true">
          <div className={`drop-zone favorite-zone ${activeDrop === "favorite" ? "active" : ""}`}>
            <span>★</span><div><strong>收藏</strong><small>拖到这里 · 收入书架并停止推荐</small></div>
          </div>
          <div className={`drop-zone uninterested-zone ${activeDrop === "uninterested" ? "active" : ""}`}>
            <span>−</span><div><strong>不感兴趣</strong><small>拖到这里 · 记住并减少相似内容</small></div>
          </div>
        </div>

        {selectedBook && (
          <article className="network-detail" aria-live="polite">
            <button className="network-detail-close" type="button" onClick={() => setSelectedId(null)} aria-label="关闭详情">×</button>
            <div className="detail-kicker"><span className={`source ${selectedBook.sourceTone}`}>{selectedBook.source}</span><span>{selectedBook.status} · {selectedBook.meta}</span></div>
            <div className="detail-title"><div><h3>{selectedBook.title}</h3><p>作者 · {selectedBook.author}</p></div><strong>{selectedBook.match}%</strong></div>
            <p className="detail-description">{selectedBook.description}</p>
            <div className="book-tags">{selectedBook.tags.map((tag) => <span className={selectedTags.has(tag) ? "hit" : ""} key={tag}>{tag}</span>)}</div>
            <div className="agent-reason network-reason"><div className="reason-icon">✦</div><p><strong>Agent 推荐理由</strong>{selectedBook.reason}</p></div>
            <div className="detail-actions">
              <a href={selectedBook.url} target="_blank" rel="noreferrer">去原站看看 ↗</a>
              <button type="button" onClick={() => { setExiting((current) => ({ ...current, [selectedBook.id]: "favorite" })); window.setTimeout(() => onArchive(selectedBook.id, "favorite"), 260); }}>★ 收藏并移出</button>
              <button type="button" onClick={() => { setExiting((current) => ({ ...current, [selectedBook.id]: "uninterested" })); window.setTimeout(() => onArchive(selectedBook.id, "uninterested"), 260); }}>不感兴趣</button>
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
