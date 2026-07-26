import { NextResponse } from "next/server";

type IncomingMessage = { role: "assistant" | "user"; content: string };
type CandidateBook = {
  id: string;
  title: string;
  author?: string;
  source?: string;
  status?: string;
  length?: string;
  tags?: string[];
  description?: string;
  publishedAt?: string;
};

const providerEndpoints: Record<string, string> = {
  openai: "https://api.openai.com/v1/chat/completions",
  deepseek: "https://api.deepseek.com/chat/completions",
};

function isSafeEndpoint(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:") return false;
    if (host === "localhost" || host.endsWith(".local") || host === "0.0.0.0" || host === "127.0.0.1") return false;
    if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

function parseAgentOutput(raw: string, candidates: CandidateBook[]) {
  const withoutFence = raw.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
  let content = withoutFence;
  let requestedIds: string[] = [];
  try {
    const start = withoutFence.indexOf("{");
    const end = withoutFence.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(withoutFence.slice(start, end + 1));
      if (typeof parsed.content === "string") content = parsed.content.trim();
      if (Array.isArray(parsed.recommendedBookIds)) {
        requestedIds = parsed.recommendedBookIds.filter((id: unknown): id is string => typeof id === "string");
      }
    }
  } catch {
    // Compatible providers may ignore the JSON-only instruction. Use their text and infer exact candidate titles.
  }
  const candidateIds = new Set(candidates.map((book) => book.id));
  let validIds = [...new Set(requestedIds.filter((id) => candidateIds.has(id)))];
  for (const book of candidates) {
    if (content.includes(book.title) && !validIds.includes(book.id)) validIds.push(book.id);
  }
  const candidateTitles = new Set(candidates.map((book) => book.title));
  const markedTitles = [...content.matchAll(/《([^》]+)》/g)].map((match) => match[1].trim());
  const containsInventedMarkedTitle = markedTitles.some((title) => !candidateTitles.has(title));
  if (candidates.length && !validIds.length) validIds = candidates.slice(0, 2).map((book) => book.id);
  if (containsInventedMarkedTitle) {
    const safeBooks = validIds
      .map((id) => candidates.find((book) => book.id === id))
      .filter((book): book is CandidateBook => Boolean(book));
    content = safeBooks.length
      ? `我已按当前条件完成真实书目检索，可以先查看${safeBooks.map((book) => `《${book.title}》${book.author ? `（${book.author}）` : ""}`).join("和")}。`
      : "这轮没有可安全引用的真实候选书目，可以调整一个条件后再试。";
  }
  return { content, recommendedBookIds: validIds.slice(0, 4) };
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { config, messages, context } = body as {
      config?: { provider?: string; model?: string; endpoint?: string; apiKey?: string; depth?: string };
      messages?: IncomingMessage[];
      context?: Record<string, unknown>;
    };

    if (!config?.apiKey || !config.model || !Array.isArray(messages)) {
      return NextResponse.json({ error: "缺少模型、密钥或对话内容" }, { status: 400 });
    }

    const endpoint = providerEndpoints[config.provider ?? ""] ?? config.endpoint ?? "";
    if (!isSafeEndpoint(endpoint)) {
      return NextResponse.json({ error: "API 地址必须是可公开访问的 HTTPS 地址" }, { status: 400 });
    }

    const rawCandidates = Array.isArray(context?.candidateBooks) ? context.candidateBooks : [];
    const candidates: CandidateBook[] = rawCandidates
      .filter((book): book is CandidateBook => Boolean(
        book
        && typeof book === "object"
        && typeof (book as CandidateBook).id === "string"
        && typeof (book as CandidateBook).title === "string",
      ))
      .slice(0, 8);
    const systemPrompt = [
      "你是中文小说发现应用‘觅文’里的寻书 Agent。",
      "你的任务是结合用户本轮表达、明确标签与行为记忆，帮助澄清偏好，并从系统已经检索出的候选书目中挑选推荐。",
      "请区分：本次意图、长期偏好、负向条件。不要擅自把一句话写成永久偏好。",
      "严禁编造书名、作者、情节、完结状态或发表时间。候选列表不为空时，只能推荐其中的书；候选列表为空时不要推荐任何具体小说。",
      "不要使用 Markdown。回答简洁、自然，不超过 180 个汉字；如果用户条件含糊，只追问一个最有区分度的问题。",
      "必须只返回一个 JSON 对象，格式为：{\"content\":\"给用户看的中文回复\",\"recommendedBookIds\":[\"候选书目ID\"]}。",
      `本轮允许推荐的候选书目：${JSON.stringify(candidates)}`,
      `当前可用偏好上下文：${JSON.stringify(context ?? {})}`,
    ].join("\n");

    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "system", content: systemPrompt }, ...messages.slice(-10)],
        temperature: config.depth === "deep" ? 0.25 : 0.4,
        max_tokens: config.depth === "fast" ? 280 : 520,
      }),
    });

    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      const detail = data?.error?.message ?? data?.message ?? `上游服务返回 ${upstream.status}`;
      return NextResponse.json({ error: detail }, { status: 502 });
    }

    const rawContent = data?.choices?.[0]?.message?.content;
    if (typeof rawContent !== "string" || !rawContent.trim()) {
      return NextResponse.json({ error: "模型没有返回可用内容" }, { status: 502 });
    }

    return NextResponse.json(parseAgentOutput(rawContent, candidates));
  } catch {
    return NextResponse.json({ error: "Agent 请求格式不正确" }, { status: 400 });
  }
}
