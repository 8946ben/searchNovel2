"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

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
  favorite?: boolean;
  uninterested?: boolean;
  userTags?: string[];
  details?: {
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
};

type Destination = "favorite" | "uninterested";
type Vector3 = { x: number; y: number; z: number };
type ProjectedNode = Vector3 & {
  left: number;
  top: number;
  scale: number;
  opacity: number;
};
type NetworkEdge = {
  sourceId: string;
  targetId: string;
  commonTags: string[];
  strength: number;
};

const NEIGHBOR_COUNT = 3;

function hashUnit(value: string, salt: number) {
  let hash = 2166136261 ^ salt;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function unitVector(value: string): Vector3 {
  const longitude = hashUnit(value, 17) * Math.PI * 2;
  const z = hashUnit(value, 83) * 2 - 1;
  const radius = Math.sqrt(Math.max(0, 1 - z * z));
  return { x: Math.cos(longitude) * radius, y: Math.sin(longitude) * radius, z };
}

function normalize(vector: Vector3): Vector3 {
  const length = Math.hypot(vector.x, vector.y, vector.z) || 1;
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

function rotatePoint(point: Vector3, yaw: number, pitch: number): Vector3 {
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const yawX = point.x * cosYaw + point.z * sinYaw;
  const yawZ = -point.x * sinYaw + point.z * cosYaw;
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  return {
    x: yawX,
    y: point.y * cosPitch - yawZ * sinPitch,
    z: point.y * sinPitch + yawZ * cosPitch,
  };
}

function archiveDestination(
  book: NetworkBook,
  archiveState: Record<string, Destination>,
): Destination | null {
  if (archiveState[book.id]) return archiveState[book.id];
  if (book.uninterested) return "uninterested";
  if (book.favorite) return "favorite";
  return null;
}

export function NovelNetwork({
  books,
  selectedTags,
  archiveState,
  onArchive,
  onUnarchive,
  onRestore,
  onRequestDetails,
  userTags,
  onAddUserTag,
  focusTarget,
  detailsLoadingId,
}: {
  books: NetworkBook[];
  selectedTags: Set<string>;
  archiveState: Record<string, Destination>;
  onArchive: (id: string, destination: Destination) => void;
  onUnarchive: (id: string, destination: Destination) => void;
  onRestore: (destination?: Destination) => void;
  onRequestDetails: (id: string) => void;
  userTags: Record<string, string[]>;
  onAddUserTag: (id: string, tag: string) => void;
  focusTarget: { id: string; requestId: number } | null;
  detailsLoadingId: string | null;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const detailPanelRef = useRef<HTMLElement>(null);
  const sphereDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    yaw: number;
    pitch: number;
  } | null>(null);
  const nodeDragRef = useRef<{
    id: string;
    pointerId: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);
  const detailDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
  } | null>(null);
  const detailResizeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originWidth: number;
    originHeight: number;
    originLeft: number;
    originTop: number;
  } | null>(null);
  const suppressClick = useRef<string | null>(null);
  const booksRef = useRef(books);
  const requestDetailsRef = useRef(onRequestDetails);
  const [canvasSize, setCanvasSize] = useState({ width: 1000, height: 760 });
  const [rotation, setRotation] = useState({ yaw: -0.45, pitch: 0.18 });
  const [rotating, setRotating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailPosition, setDetailPosition] = useState<{ left: number; top: number } | null>(null);
  const [detailSize, setDetailSize] = useState<{ width: number; height: number } | null>(null);
  const [detailFontSize, setDetailFontSize] = useState(10);
  const [activeDrop, setActiveDrop] = useState<Destination | null>(null);
  const [exiting, setExiting] = useState<Record<string, Destination>>({});
  const [nodeDrag, setNodeDrag] = useState<{ id: string; left: number; top: number } | null>(null);
  const [expandedShelf, setExpandedShelf] = useState<Destination | null>(null);
  const [tagEditorId, setTagEditorId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");

  useEffect(() => {
    booksRef.current = books;
    requestDetailsRef.current = onRequestDetails;
  }, [books, onRequestDetails]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      setCanvasSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      setDetailPosition((current) => {
        if (!current) return current;
        const panel = detailPanelRef.current;
        const panelWidth = panel?.offsetWidth ?? Math.min(450, entry.contentRect.width - 18);
        const panelHeight = panel?.offsetHeight ?? 320;
        return {
          left: Math.max(8, Math.min(entry.contentRect.width - panelWidth - 8, current.left)),
          top: Math.max(8, Math.min(entry.contentRect.height - panelHeight - 8, current.top)),
        };
      });
      setDetailSize((current) => {
        if (!current) return current;
        return {
          width: Math.max(280, Math.min(entry.contentRect.width - 16, current.width)),
          height: Math.max(220, Math.min(entry.contentRect.height - 16, current.height)),
        };
      });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    function handlePointerMove(event: PointerEvent) {
      const movingDetail = detailDragRef.current?.pointerId === event.pointerId;
      const resizingDetail = detailResizeRef.current?.pointerId === event.pointerId;
      if (!movingDetail && !resizingDetail) return;
      event.preventDefault();
      if (movingDetail) {
        const drag = detailDragRef.current;
        const canvas = canvasRef.current;
        const panel = detailPanelRef.current;
        if (drag && canvas && panel) {
          const canvasRect = canvas.getBoundingClientRect();
          const panelRect = panel.getBoundingClientRect();
          setDetailPosition({
            left: Math.max(8, Math.min(
              canvasRect.width - panelRect.width - 8,
              drag.originLeft + event.clientX - drag.startX,
            )),
            top: Math.max(8, Math.min(
              canvasRect.height - panelRect.height - 8,
              drag.originTop + event.clientY - drag.startY,
            )),
          });
        }
      }
      if (resizingDetail) {
        const resize = detailResizeRef.current;
        const canvas = canvasRef.current;
        if (resize && canvas) {
          const canvasRect = canvas.getBoundingClientRect();
          const maxWidth = Math.max(280, canvasRect.width - resize.originLeft - 8);
          const maxHeight = Math.max(220, canvasRect.height - resize.originTop - 8);
          setDetailSize({
            width: Math.max(280, Math.min(maxWidth, resize.originWidth + event.clientX - resize.startX)),
            height: Math.max(220, Math.min(maxHeight, resize.originHeight + event.clientY - resize.startY)),
          });
        }
      }
    }

    function handlePointerEnd(event: PointerEvent) {
      if (detailDragRef.current?.pointerId === event.pointerId) detailDragRef.current = null;
      if (detailResizeRef.current?.pointerId === event.pointerId) detailResizeRef.current = null;
    }

    window.addEventListener("pointermove", handlePointerMove, { passive: false });
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
    };
  }, []);

  const favoriteBooks = useMemo(
    () => books.filter((book) => archiveDestination(book, archiveState) === "favorite"),
    [archiveState, books],
  );
  const uninterestedBooks = useMemo(
    () => books.filter((book) => archiveDestination(book, archiveState) === "uninterested"),
    [archiveState, books],
  );
  const activeBooks = useMemo(
    () => books.filter((book) => !archiveDestination(book, archiveState) && !exiting[book.id]),
    [archiveState, books, exiting],
  );

  const relationshipGraph = useMemo(() => {
    const tagFrequency = new Map<string, number>();
    activeBooks.forEach((book) => {
      new Set(book.tags).forEach((tag) => tagFrequency.set(tag, (tagFrequency.get(tag) ?? 0) + 1));
    });

    const candidates = new Map<string, Array<NetworkEdge>>();
    activeBooks.forEach((book) => candidates.set(book.id, []));
    for (let sourceIndex = 0; sourceIndex < activeBooks.length; sourceIndex += 1) {
      const source = activeBooks[sourceIndex];
      const sourceTags = new Set(source.tags);
      for (let targetIndex = sourceIndex + 1; targetIndex < activeBooks.length; targetIndex += 1) {
        const target = activeBooks[targetIndex];
        const commonTags = [...new Set(target.tags.filter((tag) => sourceTags.has(tag)))];
        if (!commonTags.length) continue;
        const unionSize = new Set([...source.tags, ...target.tags]).size || 1;
        const rarity = commonTags.reduce(
          (total, tag) => total + 1 / Math.sqrt(tagFrequency.get(tag) ?? 1),
          0,
        );
        const strength = rarity * 2 + commonTags.length + commonTags.length / unionSize;
        const edge = { sourceId: source.id, targetId: target.id, commonTags, strength };
        candidates.get(source.id)?.push(edge);
        candidates.get(target.id)?.push(edge);
      }
    }

    const chosen = new Map<string, NetworkEdge>();
    activeBooks.forEach((book) => {
      const nearest = [...(candidates.get(book.id) ?? [])]
        .sort((a, b) => b.strength - a.strength)
        .slice(0, NEIGHBOR_COUNT);
      nearest.forEach((edge) => {
        const key = [edge.sourceId, edge.targetId].sort().join("::");
        chosen.set(key, edge);
      });
    });

    const edges = [...chosen.values()];
    const neighbors = new Map<string, Array<{ id: string; strength: number }>>();
    activeBooks.forEach((book) => neighbors.set(book.id, []));
    edges.forEach((edge) => {
      neighbors.get(edge.sourceId)?.push({ id: edge.targetId, strength: edge.strength });
      neighbors.get(edge.targetId)?.push({ id: edge.sourceId, strength: edge.strength });
    });
    return { edges, neighbors, tagFrequency };
  }, [activeBooks]);

  const fullSphereAnchors = useMemo(() => {
    const sortedBooks = [...books].sort((a, b) => a.id.localeCompare(b.id));
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    return new Map(sortedBooks.map((book, index) => {
      const y = 1 - (2 * (index + 0.5)) / Math.max(sortedBooks.length, 1);
      const ringRadius = Math.sqrt(Math.max(0, 1 - y * y));
      const angle = index * goldenAngle;
      return [book.id, {
        x: Math.cos(angle) * ringRadius,
        y,
        z: Math.sin(angle) * ringRadius,
      }] as const;
    }));
  }, [books]);

  const spherePoints = useMemo(() => {
    const base = new Map<string, Vector3>();
    activeBooks.forEach((book) => {
      const anchor = fullSphereAnchors.get(book.id) ?? unitVector(`book:${book.id}`);
      const semantic = book.tags.reduce(
        (sum, tag) => {
          const tagPoint = unitVector(`tag:${tag}`);
          const weight = 1 / Math.sqrt(relationshipGraph.tagFrequency.get(tag) ?? 1);
          return {
            x: sum.x + tagPoint.x * weight * 0.24,
            y: sum.y + tagPoint.y * weight * 0.24,
            z: sum.z + tagPoint.z * weight * 0.24,
          };
        },
        { x: anchor.x * 4.2, y: anchor.y * 4.2, z: anchor.z * 4.2 },
      );
      base.set(book.id, normalize(semantic));
    });

    let points = new Map(base);
    for (let iteration = 0; iteration < 2; iteration += 1) {
      const next = new Map<string, Vector3>();
      activeBooks.forEach((book) => {
        const current = points.get(book.id) ?? unitVector(book.id);
        const anchor = base.get(book.id) ?? current;
        const neighbors = relationshipGraph.neighbors.get(book.id) ?? [];
        const pulled = neighbors.reduce(
          (sum, neighbor) => {
            const point = points.get(neighbor.id);
            if (!point) return sum;
            const weight = Math.min(0.09, 0.014 * neighbor.strength);
            return {
              x: sum.x + point.x * weight,
              y: sum.y + point.y * weight,
              z: sum.z + point.z * weight,
            };
          },
          {
            x: current.x * 4.5 + anchor.x * 2.2,
            y: current.y * 4.5 + anchor.y * 2.2,
            z: current.z * 4.5 + anchor.z * 2.2,
          },
        );
        next.set(book.id, normalize(pulled));
      });
      points = next;
    }
    return points;
  }, [activeBooks, fullSphereAnchors, relationshipGraph]);

  useEffect(() => {
    if (!focusTarget || !booksRef.current.some((book) => book.id === focusTarget.id)) return;
    const point = spherePoints.get(focusTarget.id);
    const frame = window.requestAnimationFrame(() => {
      setSelectedId(focusTarget.id);
      requestDetailsRef.current(focusTarget.id);
      if (!point) return;
      const yaw = -Math.atan2(point.x, point.z);
      const forwardZ = Math.hypot(point.x, point.z);
      setRotation({ yaw, pitch: Math.atan2(point.y, forwardZ) });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusTarget, spherePoints]);

  const projectedNodes = useMemo(() => {
    const usableHeight = Math.max(360, canvasSize.height - 126);
    const radius = Math.min(canvasSize.width * 0.46, usableHeight * 0.93);
    const centerX = canvasSize.width / 2;
    const centerY = usableHeight / 2 + 8;
    const projected = new Map<string, ProjectedNode>();
    activeBooks.forEach((book) => {
      const basePoint = spherePoints.get(book.id) ?? unitVector(book.id);
      const point = rotatePoint(basePoint, rotation.yaw, rotation.pitch);
      const perspective = 2.75 / (2.75 - point.z * 0.72);
      const depth = (point.z + 1) / 2;
      projected.set(book.id, {
        ...point,
        left: centerX + point.x * radius * perspective,
        top: centerY + point.y * radius * perspective,
        scale: 0.56 + depth * 0.38,
        opacity: 0.28 + depth * 0.72,
      });
    });
    return projected;
  }, [activeBooks, canvasSize, rotation, spherePoints]);

  const visibleNodeIds = useMemo(() => {
    const maximum = canvasSize.width < 620 ? 10 : canvasSize.width < 1000 ? 14 : 18;
    const nearest = [...projectedNodes.entries()]
      .sort(([, a], [, b]) => b.z - a.z)
      .slice(0, maximum)
      .map(([id]) => id);
    if (selectedId && projectedNodes.has(selectedId) && !nearest.includes(selectedId)) nearest.push(selectedId);
    return new Set(nearest);
  }, [canvasSize.width, projectedNodes, selectedId]);

  const visibleBooks = useMemo(
    () => activeBooks.filter((book) => visibleNodeIds.has(book.id)),
    [activeBooks, visibleNodeIds],
  );

  const visibleEdges = useMemo(
    () => relationshipGraph.edges.filter(
      (edge) => visibleNodeIds.has(edge.sourceId) && visibleNodeIds.has(edge.targetId),
    ),
    [relationshipGraph.edges, visibleNodeIds],
  );

  const selectedBook = books.find((book) => book.id === selectedId) ?? null;

  function edgeStyle(edge: NetworkEdge): CSSProperties {
    const start = projectedNodes.get(edge.sourceId);
    const end = projectedNodes.get(edge.targetId);
    if (!start || !end) return { display: "none" };
    const width = Math.hypot(end.left - start.left, end.top - start.top);
    const angle = Math.atan2(end.top - start.top, end.left - start.left) * (180 / Math.PI);
    const depth = Math.max(0, (start.z + end.z + 2) / 4);
    return {
      left: `${start.left.toFixed(3)}px`,
      top: `${start.top.toFixed(3)}px`,
      width: `${width.toFixed(3)}px`,
      height: `${Math.min(3.8, 0.7 + edge.commonTags.length * 0.58).toFixed(3)}px`,
      opacity: Math.min(0.88, 0.2 + edge.strength * 0.08) * depth,
      transform: `rotate(${angle.toFixed(3)}deg)`,
      zIndex: Math.max(1, Math.round((start.z + end.z + 2) * 8)),
    };
  }

  function clampDetailPosition(left: number, top: number) {
    const canvas = canvasRef.current;
    const panel = detailPanelRef.current;
    if (!canvas || !panel) return { left, top };
    const canvasRect = canvas.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    return {
      left: Math.max(8, Math.min(canvasRect.width - panelRect.width - 8, left)),
      top: Math.max(8, Math.min(canvasRect.height - panelRect.height - 8, top)),
    };
  }

  function beginDetailDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    const canvas = canvasRef.current;
    const panel = detailPanelRef.current;
    if (!canvas || !panel) return;
    event.stopPropagation();
    const canvasRect = canvas.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const origin = {
      left: panelRect.left - canvasRect.left,
      top: panelRect.top - canvasRect.top,
    };
    detailDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: origin.left,
      originTop: origin.top,
    };
    setDetailPosition(origin);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDetailPanel(event: ReactPointerEvent<HTMLButtonElement>) {
    if (detailDragRef.current?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    updateDetailDrag(event.pointerId, event.clientX, event.clientY);
  }

  function updateDetailDrag(pointerId: number, clientX: number, clientY: number) {
    const drag = detailDragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    setDetailPosition(clampDetailPosition(
      drag.originLeft + clientX - drag.startX,
      drag.originTop + clientY - drag.startY,
    ));
  }

  function finishDetailDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (detailDragRef.current?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    detailDragRef.current = null;
  }

  function beginDetailResize(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    const canvas = canvasRef.current;
    const panel = detailPanelRef.current;
    if (!canvas || !panel) return;
    event.stopPropagation();
    const canvasRect = canvas.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const originLeft = panelRect.left - canvasRect.left;
    const originTop = panelRect.top - canvasRect.top;
    detailResizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originWidth: panelRect.width,
      originHeight: panelRect.height,
      originLeft,
      originTop,
    };
    setDetailPosition({ left: originLeft, top: originTop });
    setDetailSize({ width: panelRect.width, height: panelRect.height });
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function resizeDetailPanel(event: ReactPointerEvent<HTMLButtonElement>) {
    if (detailResizeRef.current?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    updateDetailResize(event.pointerId, event.clientX, event.clientY);
  }

  function updateDetailResize(pointerId: number, clientX: number, clientY: number) {
    const resize = detailResizeRef.current;
    const canvas = canvasRef.current;
    if (!resize || resize.pointerId !== pointerId || !canvas) return;
    const canvasRect = canvas.getBoundingClientRect();
    const maxWidth = Math.max(280, canvasRect.width - resize.originLeft - 8);
    const maxHeight = Math.max(220, canvasRect.height - resize.originTop - 8);
    setDetailSize({
      width: Math.max(280, Math.min(maxWidth, resize.originWidth + clientX - resize.startX)),
      height: Math.max(220, Math.min(maxHeight, resize.originHeight + clientY - resize.startY)),
    });
  }

  function finishDetailResize(event: ReactPointerEvent<HTMLButtonElement>) {
    if (detailResizeRef.current?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    detailResizeRef.current = null;
  }

  function beginSphereDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, a, input, .network-detail, .archive-drawer")) return;
    sphereDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      yaw: rotation.yaw,
      pitch: rotation.pitch,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setRotating(true);
  }

  function rotateSphere(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = sphereDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setRotation({
      yaw: drag.yaw + (event.clientX - drag.startX) * 0.0065,
      pitch: drag.pitch - (event.clientY - drag.startY) * 0.0065,
    });
  }

  function finishSphereDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (sphereDragRef.current?.pointerId !== event.pointerId) return;
    sphereDragRef.current = null;
    setRotating(false);
  }

  function beginNodeDrag(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    event.stopPropagation();
    const canvas = canvasRef.current;
    const projected = projectedNodes.get(id);
    if (!canvas || !projected) return;
    const rect = canvas.getBoundingClientRect();
    nodeDragRef.current = {
      id,
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left - projected.left,
      offsetY: event.clientY - rect.top - projected.top,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveNode(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    event.stopPropagation();
    const canvas = canvasRef.current;
    const drag = nodeDragRef.current;
    if (!canvas || !drag || drag.id !== id || drag.pointerId !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const left = Math.max(48, Math.min(rect.width - 48, event.clientX - rect.left - drag.offsetX));
    const top = Math.max(38, Math.min(rect.height - 38, event.clientY - rect.top - drag.offsetY));
    if (Math.hypot(event.movementX, event.movementY) > 0) drag.moved = true;
    setNodeDrag({ id, left, top });
    setActiveDrop(top >= rect.height - 120 ? (left < rect.width / 2 ? "favorite" : "uninterested") : null);
  }

  function finishNodeDrag(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    event.stopPropagation();
    const canvas = canvasRef.current;
    const drag = nodeDragRef.current;
    if (!canvas || !drag || drag.id !== id) return;
    const rect = canvas.getBoundingClientRect();
    const current = nodeDrag?.id === id ? nodeDrag : projectedNodes.get(id);
    const moved = drag.moved;
    nodeDragRef.current = null;
    setNodeDrag(null);
    if (moved) suppressClick.current = id;
    const destination = current && current.top >= rect.height - 120
      ? (current.left < rect.width / 2 ? "favorite" : "uninterested")
      : null;
    setActiveDrop(null);
    if (!destination) return;
    setExiting((state) => ({ ...state, [id]: destination }));
    window.setTimeout(() => {
      onArchive(id, destination);
      setExiting((state) => {
        const next = { ...state };
        delete next[id];
        return next;
      });
      if (selectedId === id) setSelectedId(null);
    }, 280);
  }

  function selectNode(id: string) {
    if (suppressClick.current === id) {
      suppressClick.current = null;
      return;
    }
    setSelectedId(id);
    onRequestDetails(id);
  }

  function submitUserTag(bookId: string) {
    const value = tagDraft.trim();
    if (!value) return;
    onAddUserTag(bookId, value);
    setTagDraft("");
    setTagEditorId(null);
  }

  const currentShelfBooks = expandedShelf === "favorite" ? favoriteBooks : uninterestedBooks;
  const preferenceLabel = [...selectedTags].join(" · ") || "自由探索";

  return (
    <div className={`network-shell sphere-network ${selectedBook ? "detail-open" : ""}`}>
      <div className="network-toolbar">
        <span className="network-intent"><i />本轮偏好 · <strong>{preferenceLabel}</strong></span>
        <span>每本书仅连接最相近的 {NEIGHBOR_COUNT} 本 · 共同标签越强，位置越近</span>
        <button
          className="network-reset"
          type="button"
          onClick={() => setRotation({ yaw: -0.45, pitch: 0.18 })}
          title="回到初始观察角度"
        >
          复位视角
        </button>
      </div>

      <div
        className={`network-canvas ${rotating ? "rotating" : ""}`}
        ref={canvasRef}
        onPointerDown={beginSphereDrag}
        onPointerMove={rotateSphere}
        onPointerUp={finishSphereDrag}
        onPointerCancel={finishSphereDrag}
      >
        <div className="network-grid" />
        <div className="sphere-halo" aria-hidden="true">
          <span className="sphere-ring ring-a" />
          <span className="sphere-ring ring-b" />
          <span className="sphere-ring ring-c" />
        </div>
        <div className="sphere-guide">
          拖动空白处旋转书库 · 当前展示 {visibleNodeIds.size} / {activeBooks.length} 个节点
        </div>

        {visibleEdges.map((edge) => (
          <span
            className="network-edge sphere-edge"
            style={edgeStyle(edge)}
            key={`${edge.sourceId}-${edge.targetId}`}
            title={`共同标签：${edge.commonTags.join("、")}`}
          />
        ))}

        {visibleBooks.map((book) => {
          const projected = projectedNodes.get(book.id);
          if (!projected) return null;
          const dragging = nodeDrag?.id === book.id;
          const left = dragging ? nodeDrag.left : projected.left;
          const top = dragging ? nodeDrag.top : projected.top;
          const style: CSSProperties = {
            left: `${left.toFixed(3)}px`,
            top: `${top.toFixed(3)}px`,
            opacity: Number(projected.opacity.toFixed(4)),
            zIndex: dragging ? 48 : Math.max(4, Math.round((projected.z + 1) * 30)),
            transform: `translate(-50%, -50%) scale(${dragging ? 1 : projected.scale.toFixed(4)})`,
          };
          return (
            <button
              className={`novel-node sphere-node ${book.sourceTone} ${selectedId === book.id ? "selected" : ""} ${exiting[book.id] ? `exit-${exiting[book.id]}` : ""}`}
              style={style}
              key={book.id}
              type="button"
              onPointerDown={(event) => beginNodeDrag(event, book.id)}
              onPointerMove={(event) => moveNode(event, book.id)}
              onPointerUp={(event) => finishNodeDrag(event, book.id)}
              onPointerCancel={(event) => finishNodeDrag(event, book.id)}
              onClick={() => selectNode(book.id)}
              aria-label={`${book.title}，作者 ${book.author}，匹配度 ${book.match}%`}
            >
              <span className="node-score">{book.match}%</span>
              <strong>{book.title}</strong>
              <em>{book.author}</em>
            </button>
          );
        })}

        <div className="drop-zones">
          <button
            className={`drop-zone favorite-zone ${activeDrop === "favorite" ? "active" : ""} ${expandedShelf === "favorite" ? "expanded" : ""}`}
            type="button"
            onClick={() => setExpandedShelf((current) => current === "favorite" ? null : "favorite")}
            aria-expanded={expandedShelf === "favorite"}
          >
            <span>★</span>
            <div><strong>收藏 <b>{favoriteBooks.length}</b></strong><small>拖入收藏 · 点击展开管理</small></div>
          </button>
          <button
            className={`drop-zone uninterested-zone ${activeDrop === "uninterested" ? "active" : ""} ${expandedShelf === "uninterested" ? "expanded" : ""}`}
            type="button"
            onClick={() => setExpandedShelf((current) => current === "uninterested" ? null : "uninterested")}
            aria-expanded={expandedShelf === "uninterested"}
          >
            <span>−</span>
            <div><strong>不感兴趣 <b>{uninterestedBooks.length}</b></strong><small>拖入排除 · 点击展开管理</small></div>
          </button>
        </div>

        {expandedShelf && (
          <section className={`archive-drawer ${expandedShelf}`} aria-label={`${expandedShelf === "favorite" ? "收藏" : "不感兴趣"}书籍管理`}>
            <header>
              <div>
                <small>{expandedShelf === "favorite" ? "MY COLLECTION" : "HIDDEN BOOKS"}</small>
                <h3>{expandedShelf === "favorite" ? "收藏书架" : "不感兴趣"}</h3>
                <p>{currentShelfBooks.length} 本书已退出推荐球面</p>
              </div>
              <div className="archive-drawer-actions">
                <button type="button" disabled={!currentShelfBooks.length} onClick={() => onRestore(expandedShelf)}>全部移回网络</button>
                <button type="button" onClick={() => setExpandedShelf(null)} aria-label="关闭书架">×</button>
              </div>
            </header>
            {currentShelfBooks.length ? (
              <div className="archive-book-list">
                {currentShelfBooks.map((book) => (
                  <article key={book.id}>
                    <button className="archive-book-main" type="button" onClick={() => {
                      setSelectedId(book.id);
                      onRequestDetails(book.id);
                      setExpandedShelf(null);
                    }}>
                      <span className={`archive-source ${book.sourceTone}`}>{book.source}</span>
                      <strong>{book.title}</strong>
                      <small>{book.author} · {book.meta}</small>
                      <em>{book.tags.slice(0, 3).join(" · ") || "暂无标签"}</em>
                    </button>
                    <button className="archive-restore" type="button" onClick={() => onUnarchive(book.id, expandedShelf)}>
                      移回网络
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <div className="archive-empty">这里还没有书。你可以把球面上的节点拖到这个区域。</div>
            )}
          </section>
        )}

        {selectedBook && (
          <article
            className="network-detail"
            ref={detailPanelRef}
            style={{
              ...(detailPosition ? { left: detailPosition.left, top: detailPosition.top, right: "auto" } : {}),
              ...(detailSize ? { width: detailSize.width, height: detailSize.height, maxHeight: "none" } : {}),
              fontSize: `${detailFontSize}px`,
            }}
            aria-live="polite"
          >
            <button className="network-detail-close" type="button" onClick={() => setSelectedId(null)} aria-label="关闭详情">×</button>
            <div className="network-detail-font-tools" role="group" aria-label="调整详情字号">
              <button
                type="button"
                onClick={() => setDetailFontSize((current) => Math.max(8, current - 1))}
                disabled={detailFontSize <= 8}
                aria-label="减小详情字号"
                title="减小字号"
              >
                A−
              </button>
              <button
                className="detail-font-value"
                type="button"
                onClick={() => setDetailFontSize(10)}
                aria-label={`当前字号 ${detailFontSize} 像素，点击恢复默认`}
                title="点击恢复默认字号"
              >
                {detailFontSize}px
              </button>
              <button
                type="button"
                onClick={() => setDetailFontSize((current) => Math.min(16, current + 1))}
                disabled={detailFontSize >= 16}
                aria-label="增大详情字号"
                title="增大字号"
              >
                A+
              </button>
            </div>
            <button
              className="network-detail-drag-handle"
              type="button"
              onPointerDown={beginDetailDrag}
              onPointerMove={moveDetailPanel}
              onPointerUp={finishDetailDrag}
              onPointerCancel={finishDetailDrag}
              onDoubleClick={() => setDetailPosition(null)}
              title="拖动移动详情面板，双击恢复默认位置"
              aria-label="拖动移动详情面板"
            >
              <span className={`source ${selectedBook.sourceTone}`}>{selectedBook.source}</span>
              <span>{selectedBook.status} · {selectedBook.meta}</span>
              <span className="detail-drag-grip" aria-hidden="true">⠿</span>
            </button>
            <div className="network-detail-scroll">
            <div className="detail-title">
              <div>
                <h3><a className="book-title-link" href={selectedBook.url} target="_blank" rel="noreferrer" title="去原站查看">{selectedBook.title}<span aria-hidden="true">↗</span></a></h3>
                <p>作者 · {selectedBook.author}</p>
              </div>
              <strong>{selectedBook.match}%</strong>
            </div>
            {detailsLoadingId === selectedBook.id && <p className="detail-loading"><span />正在读取 SQLite；本地无详情时自动补取…</p>}
            {selectedBook.details?.fetchedAt && (
              <dl className="jjwxc-primary-facts">
                <div><dt>文章类型</dt><dd>{selectedBook.details.category || "—"}</dd></div>
                <div><dt>全文字数</dt><dd>{selectedBook.details.wordCount.toLocaleString("zh-CN")} 字</dd></div>
              </dl>
            )}
            <section className="detail-copy">
              <h4>作品文案</h4>
              <p className="detail-description">{selectedBook.description}</p>
            </section>
            <div className="book-tags network-book-tags">
              {selectedBook.tags.map((tag) => <span className={selectedTags.has(tag) ? "hit" : ""} key={tag}>{tag}</span>)}
              {[...new Set([...(selectedBook.userTags ?? []), ...(userTags[selectedBook.id] ?? [])])].map((tag) => <span className="personal" key={tag}>◆ {tag}</span>)}
              {tagEditorId === selectedBook.id ? (
                <input
                  className="inline-tag-input"
                  autoFocus
                  value={tagDraft}
                  onChange={(event) => setTagDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      submitUserTag(selectedBook.id);
                    }
                    if (event.key === "Escape") {
                      setTagDraft("");
                      setTagEditorId(null);
                    }
                  }}
                  onBlur={() => { setTagDraft(""); setTagEditorId(null); }}
                  placeholder="输入标签后回车"
                  aria-label={`给《${selectedBook.title}》添加用户标签`}
                />
              ) : (
                <button className="add-tag-chip" type="button" onClick={() => { setTagEditorId(selectedBook.id); setTagDraft(""); }} title="添加用户标签" aria-label={`给《${selectedBook.title}》添加用户标签`}>＋</button>
              )}
            </div>
            {selectedBook.details?.fetchedAt && (
              <dl className="jjwxc-detail-grid secondary">
                <div><dt>作品视角</dt><dd>{selectedBook.details.view || "—"}</dd></div>
                <div><dt>所属系列</dt><dd>{selectedBook.details.series || "—"}</dd></div>
                <div><dt>文章进度</dt><dd>{selectedBook.details.status || "—"}</dd></div>
                <div><dt>非 V 章均点击</dt><dd>{selectedBook.details.nonVAvgClicks?.toLocaleString("zh-CN") ?? "—"}</dd></div>
                <div><dt>总书评数</dt><dd>{selectedBook.details.reviewCount?.toLocaleString("zh-CN") ?? "—"}</dd></div>
                <div><dt>当前收藏数</dt><dd>{selectedBook.details.favoriteCount?.toLocaleString("zh-CN") ?? "—"}</dd></div>
                <div><dt>营养液数</dt><dd>{selectedBook.details.nutritionCount?.toLocaleString("zh-CN") ?? "—"}</dd></div>
                <div><dt>文章积分</dt><dd>{selectedBook.details.score.toLocaleString("zh-CN")}</dd></div>
                <div><dt>霸王票全站排行</dt><dd>{selectedBook.details.overlordRank ? `第 ${selectedBook.details.overlordRank.toLocaleString("zh-CN")} 名` : "—"}</dd></div>
                <div className="date"><dt>发表时间</dt><dd>{selectedBook.details.publishedAt || "—"}</dd></div>
                <div className="date"><dt>最后更新时间</dt><dd>{selectedBook.details.updatedAt || "—"}</dd></div>
              </dl>
            )}
            {!archiveDestination(selectedBook, archiveState) ? (
              <div className="detail-actions">
                <button type="button" onClick={() => onArchive(selectedBook.id, "favorite")}>★ 收藏并移出</button>
                <button type="button" onClick={() => onArchive(selectedBook.id, "uninterested")}>不感兴趣</button>
              </div>
            ) : (
              <div className="detail-actions single">
                <button type="button" onClick={() => onUnarchive(selectedBook.id, archiveDestination(selectedBook, archiveState) as Destination)}>移回关系网络</button>
              </div>
            )}
            </div>
            <button
              className="network-detail-resize-handle"
              type="button"
              onPointerDown={beginDetailResize}
              onPointerMove={resizeDetailPanel}
              onPointerUp={finishDetailResize}
              onPointerCancel={finishDetailResize}
              onDoubleClick={() => setDetailSize(null)}
              title="拖动调整宽高，双击恢复自动尺寸"
              aria-label="拖动调整详情面板宽高"
            >
              ↘
            </button>
          </article>
        )}
      </div>
    </div>
  );
}
