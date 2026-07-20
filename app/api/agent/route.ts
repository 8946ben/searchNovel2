import { NextResponse } from "next/server";

type IncomingMessage = { role: "assistant" | "user"; content: string };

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

    const systemPrompt = [
      "你是中文小说发现应用‘觅文’里的寻书 Agent。",
      "你的任务是结合用户本轮表达、明确标签与行为记忆，帮助澄清阅读偏好，并解释推荐判断。",
      "请区分：本次意图、长期偏好、负向条件。不要擅自把一句话写成永久偏好。",
      "回答简洁、自然，不超过 180 个汉字；如果用户条件含糊，只追问一个最有区分度的问题。",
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

    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      return NextResponse.json({ error: "模型没有返回可用内容" }, { status: 502 });
    }

    return NextResponse.json({ content: content.trim() });
  } catch {
    return NextResponse.json({ error: "Agent 请求格式不正确" }, { status: 400 });
  }
}
