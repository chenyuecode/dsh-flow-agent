// Adapted from the steel-plan review HarnessModel. Provider error codes follow
// the audit plugin’s allowlisted diagnostic contract.
export class AgentError extends Error {
  constructor(message, status = 400, code = "INVALID_REQUEST") {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const messages = {
  AUTH: "模型认证失败，请检查 Harness 账号配置。",
  MISSING_CREDENTIAL: "尚未配置模型凭据。",
  UNKNOWN_MODEL: "所选模型当前不可用。",
  UNSUPPORTED_REASONING_EFFORT: "所选模型不支持此思考深度。",
  RATE_LIMIT: "模型请求过于频繁，请稍后重试。",
  QUOTA: "模型额度不足。",
  ACCOUNT_QUOTA: "模型账户额度不足。",
  CONTEXT_WINDOW_EXCEEDED: "本次请求超出所选模型的输入限额。",
  ABORTED: "模型请求已取消。",
  TIMEOUT: "模型在等待时限内未返回有效进展。",
  TRANSPORT: "模型连接中断，未收到完整回复。",
  MAX_TOKENS: "模型输出未完整返回。",
  MODEL_ERROR: "模型调用失败，请检查 Harness 中的连接配置。",
  MODEL_UNAVAILABLE: "当前未连接 Harness 模型服务。",
  MODEL_CONFIG_MISMATCH: "实际模型或思考深度与保存配置不一致，请重新选择。",
  EMPTY_MODEL_RESPONSE: "模型返回了空内容。",
  NO_ADAPTER: "所选模型提供方当前不可用。",
  INVALID_CATALOG: "模型目录返回了无法使用的信息。",
  INVALID_MODEL_INFO: "模型能力信息无法使用。",
  INVALID_MODEL_CONFIG: "请选择模型提供方和模型。",
};
const transportCodes = new Set([
  "TRANSPORT",
  "NETWORK_ERROR",
  "ECONNRESET",
  "ECONNABORTED",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "ENETDOWN",
  "ENETRESET",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

function providerErrorCode(code) {
  if (transportCodes.has(code)) return "TRANSPORT";
  return typeof code === "string" && Object.hasOwn(messages, code) ? code : "MODEL_ERROR";
}

function providerError(error) {
  if (error instanceof AgentError) return error;
  const code = providerErrorCode(error?.code ?? error?.cause?.code);
  return new AgentError(messages[code], 502, code);
}

function advancesStream(chunk) {
  if (chunk.type === "block-start") return typeof chunk.blockType === "string";
  if (chunk.type === "block-end") return chunk.block != null;
  return (
    (chunk.type === "text-delta" || chunk.type === "reasoning-delta") &&
    typeof chunk.text === "string" &&
    chunk.text.length > 0
  );
}

export class HarnessModel {
  constructor(llm, timeoutMs = 180000, totalTimeoutMs = timeoutMs * 3) {
    this.llm = llm;
    this.timeoutMs = timeoutMs;
    this.totalTimeoutMs = totalTimeoutMs;
  }
  async catalog() {
    if (!this.llm) return { providers: [], available: false };
    let providers;
    try {
      providers = await this.llm.listProviders();
    } catch (error) {
      throw providerError(error);
    }
    return {
      available: true,
      providers: await Promise.all(
        providers.map(async (p) => {
          try {
            return {
              id: p.id,
              name: p.name || p.id,
              models: (await this.llm.listModels(p.id))
                .filter(
                  (m) =>
                    !m.inputModalities || m.inputModalities.includes("text"),
                )
                .map((m) => ({ id: m.id, name: m.name || m.id })),
            };
          } catch {
            return {
              id: p.id,
              name: p.name || p.id,
              models: [],
              error: "模型列表读取失败",
            };
          }
        }),
      ),
    };
  }
  async info(provider, model, signal) {
    if (!this.llm) throw new AgentError(messages.MODEL_UNAVAILABLE, 503, "MODEL_UNAVAILABLE");
    try {
      const info = await this.llm.resolveModelInfo(provider, model, signal);
      const efforts = info.reasoning?.efforts?.map(e => ({ id: e.id, name: e.name || e.id })) ?? [];
      const { defaultEffort } = info.reasoning ?? {};
      return {
        efforts,
        ...(efforts.some(e => e.id === defaultEffort) ? { defaultEffort } : {}),
      };
    } catch (error) {
      throw providerError(error);
    }
  }
  async validate(config, signal) {
    if (!config?.provider || !config?.model)
      throw new AgentError(messages.INVALID_MODEL_CONFIG, 400, "INVALID_MODEL_CONFIG");
    const catalog = await this.catalog();
    if (!catalog.available) throw new AgentError(messages.MODEL_UNAVAILABLE, 503, "MODEL_UNAVAILABLE");
    if (!catalog.providers.find(p => p.id === config.provider)?.models.some(m => m.id === config.model))
      throw new AgentError("所选模型不在当前可用列表中，请重新选择。", 400, "UNKNOWN_MODEL");
    const { efforts } = await this.info(config.provider, config.model, signal);
    if (efforts.length ? !efforts.some(e => e.id === config.reasoningEffort) : !!config.reasoningEffort)
      throw new AgentError(messages.UNSUPPORTED_REASONING_EFFORT, 400, "UNSUPPORTED_REASONING_EFFORT");
    return {
      provider: config.provider,
      model: config.model,
      ...(config.reasoningEffort ? { reasoningEffort: config.reasoningEffort } : {}),
    };
  }
  async invoke(config, prompt, signal, onPrepared = () => {}) {
    if (!this.llm) throw new AgentError(messages.MODEL_UNAVAILABLE, 503, "MODEL_UNAVAILABLE");
    if (!config?.provider || !config?.model)
      throw new AgentError(messages.INVALID_MODEL_CONFIG, 400, "INVALID_MODEL_CONFIG");
    const controller = new AbortController();
    const stop = () => controller.abort(signal?.reason || new Error("ABORTED"));
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    const idleTimer = setTimeout(
      () => controller.abort(new AgentError(messages.TIMEOUT, 502, "TIMEOUT")),
      this.timeoutMs,
    );
    const totalTimer = setTimeout(
      () =>
        controller.abort(
          new AgentError("模型达到本次调用的总时限。", 502, "TIMEOUT"),
        ),
      this.totalTimeoutMs,
    );
    let usage;
    let rejectAbort;
    const aborted = new Promise((_, reject) => {
      rejectAbort = () => {
        const reason = controller.signal.reason;
        reject(
          reason instanceof AgentError
            ? reason
            : new AgentError(messages.ABORTED, 400, "ABORTED"),
        );
      };
      controller.signal.addEventListener("abort", rejectAbort, { once: true });
      if (controller.signal.aborted) rejectAbort();
    });
    try {
      return await Promise.race([
        aborted,
        (async () => {
          const prepared = await this.llm.prepareCall(
            config,
            controller.signal,
          );
          controller.signal.throwIfAborted();
          await onPrepared(prepared.config);
          if (
            prepared.config.provider !== config.provider ||
            prepared.config.model !== config.model ||
            prepared.config.reasoningEffort !== config.reasoningEffort
          )
            throw new AgentError(
              messages.MODEL_CONFIG_MISMATCH,
              409,
              "MODEL_CONFIG_MISMATCH",
            );
          controller.signal.throwIfAborted();
          const blocks = new Map();
          for await (const chunk of prepared.stream({
            ...prepared.config,
            messages: [
              { role: "user", content: [{ type: "text", text: prompt }] },
            ],
            tools: [],
            signal: controller.signal,
          })) {
            controller.signal.throwIfAborted();
            if (advancesStream(chunk)) idleTimer.refresh();
            if (chunk.type === "text-delta")
              blocks.set(
                chunk.index,
                (blocks.get(chunk.index) || "") + chunk.text,
              );
            if (chunk.type === "block-end" && chunk.block.type === "text")
              blocks.set(chunk.index, chunk.block.text);
            if (chunk.type === "usage" && chunk.usage != null) {
              if (JSON.stringify(usage) !== JSON.stringify(chunk.usage))
                idleTimer.refresh();
              usage = chunk.usage;
            }
            if (chunk.type === "finish") {
              if (chunk.reason.kind !== "stop") {
                const code = providerErrorCode(
                  chunk.reason.failure?.code ||
                    (chunk.reason.kind === "max-tokens"
                      ? "MAX_TOKENS"
                      : "MODEL_ERROR"),
                );
                throw new AgentError(
                  messages[code] || messages.MODEL_ERROR,
                  502,
                  code,
                );
              }
              const text = [...blocks]
                .sort(([a], [b]) => a - b)
                .map(([, b]) => b)
                .join("");
              if (!text.trim())
                throw new AgentError(messages.EMPTY_MODEL_RESPONSE, 502, "EMPTY_MODEL_RESPONSE");
              return { text, usage, config: prepared.config };
            }
          }
          throw new AgentError(messages.TRANSPORT, 502, "TRANSPORT");
        })(),
      ]);
    } catch (error) {
      throw providerError(error);
    } finally {
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      signal?.removeEventListener("abort", stop);
      controller.signal.removeEventListener("abort", rejectAbort);
    }
  }
}
