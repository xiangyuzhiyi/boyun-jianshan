"use strict";

const ZHIHU_SEARCH_URL = "https://developer.zhihu.com/api/v1/content/zhihu_search";
const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const allowedOrigin = process.env.BOYUN_ALLOWED_ORIGIN?.trim();
const CACHE_TTL_MS = 3 * 60_000;
const recommendedCache = new Map();

function loadCore() {
  return import("./core.mjs");
}

function integrationStatus(env) {
  const credentialConfigured = Boolean(env.ZHIHU_ACCESS_SECRET && env.ZHIHU_ACCESS_SECRET.trim());
  const displayApproved = env.ZHIHU_DYNAMIC_DISPLAY_APPROVED === "confirmed";
  const aiApproved = env.ZHIHU_AI_SUMMARY_APPROVED === "confirmed";
  const aiCredentialConfigured = Boolean(env.DEEPSEEK_API_KEY && env.DEEPSEEK_API_KEY.trim());
  const gaps = [];
  if (!credentialConfigured) gaps.push("服务端尚未配置知乎 Access Secret。");
  if (!displayApproved) gaps.push("任意搜索结果的标题、摘要动态展示许可待核实。");
  if (!aiApproved) gaps.push("将官方标题、摘要交给 AI 处理的许可待核实。");
  if (!aiCredentialConfigured) gaps.push("服务端尚未配置 DeepSeek 官方密钥。");
  return {
    credentialConfigured,
    displayApproved,
    aiApproved,
    aiCredentialConfigured,
    searchReady: credentialConfigured && displayApproved,
    aiReady: aiApproved && aiCredentialConfigured,
    gaps,
    maxResults: 10,
    provider: "DeepSeek 官方",
  };
}

function corsHeaders(requestOrigin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (allowedOrigin && requestOrigin === allowedOrigin) {
    headers["Access-Control-Allow-Origin"] = allowedOrigin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Vary"] = "Origin";
  }
  return headers;
}

function jsonResponse(statusCode, payload, requestOrigin) {
  return {
    statusCode,
    headers: corsHeaders(requestOrigin),
    body: JSON.stringify(payload),
  };
}

async function readUpstreamJson(response, SearchError, code, message) {
  const text = await response.text();
  if (text.length > 2_000_000) throw new SearchError(code, message);
  try {
    return JSON.parse(text);
  } catch {
    throw new SearchError(code, message);
  }
}

async function deepseekRequest(path, env, SearchError, body) {
  if (!env.DEEPSEEK_API_KEY || !env.DEEPSEEK_API_KEY.trim()) {
    throw new SearchError("ai_setup_required", "服务端尚未配置 DeepSeek 官方密钥。", 503);
  }
  let response;
  try {
    response = await fetch(DEEPSEEK_BASE_URL + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${env.DEEPSEEK_API_KEY.trim()}`,
        "Content-Type": "application/json",
        "User-Agent": "BoyunSearchCloudFn/1.5",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(body ? 30000 : 10000),
    });
    if (response.ok) {
      return await readUpstreamJson(response, SearchError, "invalid_ai", "DeepSeek 返回格式异常，筛选未完成。");
    }
  } catch (error) {
    if (error instanceof SearchError) throw error;
    if (["TimeoutError", "AbortError"].includes(error.name)) {
      throw new SearchError("ai_timeout", "DeepSeek 响应超时，筛选未完成。", 504);
    }
    throw new SearchError("ai_network", "当前无法连接 DeepSeek，筛选未完成。");
  }
  if ([401, 403].includes(response.status)) throw new SearchError("ai_auth", "DeepSeek 官方密钥鉴权失败，筛选未完成。", 502);
  if ([402, 429].includes(response.status)) throw new SearchError("ai_quota", "DeepSeek 额度或调用频率受限，筛选未完成。", 429);
  throw new SearchError("ai_unavailable", "DeepSeek 暂时不可用，筛选未完成。");
}

function validateQuery(query, SearchError) {
  if (typeof query !== "string" || !query.trim() || query.trim().length > 120 || /[\u0000-\u001f]/.test(query)) {
    throw new SearchError("invalid_query", "请输入 1 至 120 字的话题。", 400);
  }
  return query.trim();
}

function validateFilterPayload(body, SearchError) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["query", "items", "model"].includes(k))) {
    throw new SearchError("invalid_request", "请从当前搜索结果发起初筛。", 400);
  }
  const query = validateQuery(body.query, SearchError);
  if (typeof body.model !== "string" || !["deepseek-flash", "deepseek-v4-pro"].includes(body.model)) {
    throw new SearchError("model_not_granted", "请选择可用的模型。", 400);
  }
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 10) {
    throw new SearchError("invalid_request", "初筛条目数量异常，请重新搜索后重试。", 400);
  }
  const seen = new Set();
  const sanitized = body.items.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).some(k => !["key", "title", "summary"].includes(k))) {
      throw new SearchError("invalid_request", "初筛条目格式异常，请重新搜索后重试。", 400);
    }
    const key = typeof item.key === "string" && /^r(?:[1-9]|10)$/.test(item.key) ? item.key : "";
    if (!key || seen.has(key)) throw new SearchError("invalid_request", "初筛条目标识异常，请重新搜索后重试。", 400);
    seen.add(key);
    return {
      key,
      title: typeof item.title === "string" ? item.title.slice(0, 400) : "",
      summary: typeof item.summary === "string" ? item.summary.slice(0, 4000) : "",
    };
  });
  return { query, items: sanitized, model: body.model };
}

function parseEvent(event) {
  const headers = {};
  for (const [k, v] of Object.entries(event?.headers || {})) {
    headers[k.toLowerCase()] = v;
  }
  const method = (event?.httpMethod || event?.requestContext?.http?.method || "GET").toUpperCase();
  const rawPath = event?.path || event?.requestContext?.http?.path || "/";
  const path = rawPath.replace(/^\/boyun-search-api(?=\/|$)/, "") || "/";
  let bodyText = event?.body || "";
  if (event?.isBase64Encoded && typeof bodyText === "string") {
    bodyText = Buffer.from(bodyText, "base64").toString("utf8");
  }
  return { method, path, headers, bodyText };
}

exports.main = async (event) => {
  const core = await loadCore();
  const { SearchError, normalizeSearch, composeSearchResults, filterMessages, validateDecisions } = core;
  const { method, path, headers, bodyText } = parseEvent(event);
  const requestOrigin = headers.origin || "";
  const env = process.env;

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(requestOrigin), body: "" };
  }

  try {
    if ((path === "/api/status" || path === "/status") && method === "GET") {
      return jsonResponse(200, integrationStatus(env), requestOrigin);
    }

    if ((path === "/api/models" || path === "/models") && method === "GET") {
      const payload = await deepseekRequest("/models", env, SearchError);
      if (!Array.isArray(payload.data) || !payload.data.length) {
        throw new SearchError("invalid_models", "DeepSeek 模型目录格式异常，请稍后重试。");
      }
      const models = payload.data
        .filter(m => typeof m?.id === "string" && m.id.trim())
        .map(m => ({ id: m.id, name: typeof m.name === "string" ? m.name : m.id }));
      return jsonResponse(200, {
        models,
        defaultModel: models.some(m => m.id === "deepseek-flash") ? "deepseek-flash" : models[0].id,
      }, requestOrigin);
    }

    if ((path === "/api/search" || path === "/search") && method === "POST") {
      let body;
      try {
        body = JSON.parse(bodyText || "{}");
      } catch {
        throw new SearchError("invalid_request", "请求格式异常，请重试。", 400);
      }
      const query = validateQuery(body?.query, SearchError);
      const status = integrationStatus(env);
      if (!status.searchReady) throw new SearchError("setup_required", status.gaps.join(" "), 503);

      if (["化妆品", "家居装修"].includes(query)) {
        const hit = recommendedCache.get(query);
        if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
          return jsonResponse(200, { ...hit.data, cached: true }, requestOrigin);
        }
      }

      const upstreamUrl = new URL(ZHIHU_SEARCH_URL);
      upstreamUrl.searchParams.set("Query", query);
      upstreamUrl.searchParams.set("Count", "10");
      let response;
      try {
        response = await fetch(upstreamUrl, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${env.ZHIHU_ACCESS_SECRET.trim()}`,
            "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
            "Content-Type": "application/json",
            "User-Agent": "BoyunSearchCloudFn/1.5",
          },
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
      } catch (error) {
        if (["TimeoutError", "AbortError"].includes(error.name)) {
          throw new SearchError("search_timeout", "知乎搜索响应超时，请稍后重试。", 504);
        }
        throw new SearchError("search_network", "当前无法连接知乎官方搜索，请稍后重试。");
      }
      if (!response.ok) {
        const message = [401, 403].includes(response.status)
          ? "知乎搜索鉴权或权限校验失败，请检查服务端凭证和账号权限。"
          : response.status === 429 ? "知乎搜索调用受限，请稍后重试。" : "知乎搜索暂时不可用，请稍后重试。";
        throw new SearchError("search_http", message);
      }
      const upstreamPayload = await readUpstreamJson(response, SearchError, "invalid_upstream", "知乎搜索返回格式异常，本次搜索未完成。");
      if (upstreamPayload && upstreamPayload.Code !== 0) {
        console.error("zhihu upstream non-zero", { Code: upstreamPayload.Code });
      }
      const normalized = normalizeSearch(upstreamPayload);
      const composed = {
        ...normalized,
        ...composeSearchResults(query, normalized.items),
        aiApproved: status.aiApproved,
        receivedAt: new Date().toISOString(),
      };
      if (["化妆品", "家居装修"].includes(query)) {
        recommendedCache.set(query, { ts: Date.now(), data: composed });
      }
      return jsonResponse(200, composed, requestOrigin);
    }

    if ((path === "/api/filter" || path === "/filter") && method === "POST") {
      if (env.ZHIHU_AI_SUMMARY_APPROVED !== "confirmed") {
        throw new SearchError("ai_permission_required", "标题与摘要的 AI 处理许可待核实，筛选未完成。", 503);
      }
      let body;
      try {
        if (Buffer.byteLength(bodyText || "", "utf8") > 80_000) {
          throw new SearchError("invalid_request", "请求过长，请缩短后重试。", 400);
        }
        body = JSON.parse(bodyText || "{}");
      } catch (err) {
        if (err instanceof SearchError) throw err;
        throw new SearchError("invalid_request", "请求格式异常，请重试。", 400);
      }
      const { query, items, model } = validateFilterPayload(body, SearchError);
      const batches = items.length > 5 ? [items.slice(0, 5), items.slice(5)] : [items];
      const responses = await Promise.all(batches.map(async batch => {
        const payload = await deepseekRequest("/chat/completions", env, SearchError, {
          model,
          messages: filterMessages(query, batch),
          thinking: { type: "disabled" },
          temperature: 0.2,
          response_format: { type: "json_object" },
          max_tokens: 2048,
          stream: false,
        });
        const choice = payload.choices?.[0];
        if (choice?.finish_reason !== "stop" || typeof choice.message?.content !== "string" || choice.message.content.length > 20000) {
          throw new SearchError("invalid_ai", "DeepSeek 返回不完整，筛选未完成。");
        }
        return {
          decisions: validateDecisions(choice.message.content, batch),
          model: typeof payload.model === "string" ? payload.model : model,
          usage: payload.usage,
        };
      }));
      const merged = [];
      let inputTokens = 0;
      let outputTokens = 0;
      let resolvedModel = model;
      for (const part of responses) {
        for (const [key, decision] of part.decisions) merged.push({ key, ...decision });
        if (part.model) resolvedModel = part.model;
        inputTokens += Number.isSafeInteger(part.usage?.prompt_tokens) ? part.usage.prompt_tokens : 0;
        outputTokens += Number.isSafeInteger(part.usage?.completion_tokens) ? part.usage.completion_tokens : 0;
      }
      return jsonResponse(200, {
        items: merged,
        model: resolvedModel,
        usage: { inputTokens, outputTokens },
      }, requestOrigin);
    }

    return jsonResponse(404, { error: "接口不存在。" }, requestOrigin);
  } catch (error) {
    return jsonResponse(error instanceof SearchError ? error.status : 500, {
      code: error instanceof SearchError ? error.code : "internal_error",
      error: error instanceof SearchError ? error.message : "云端搜索服务暂时不可用。",
    }, requestOrigin);
  }
};
