// Side-panel model catalog (T7.2).
export const SIDE_PANEL_MODELS = Object.freeze({
  work: [
    { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", subtitle: "Mặc định • Chuẩn JSON & Điều khiển DOM nhanh", pillMain: "Gemini 3.5", pillSub: "Flash", provider: "gemini", model: "gemini-3.5-flash" },
    { id: "gemini-3-flash", label: "Gemini 3.0 Flash", subtitle: "Phản hồi tức thì", pillMain: "Gemini 3.0", pillSub: "Flash", provider: "gemini", model: "gemini-3-flash-preview" },
    { id: "gemini-3.1-pro", label: "Gemini 3.1 Pro", subtitle: "Suy luận sâu & Lập kế hoạch đa bước", pillMain: "Gemini 3.1", pillSub: "Pro", provider: "gemini", model: "gemini-3.1-pro-preview" },
    { id: "gemini-flash-latest", label: "Gemini Flash Latest", subtitle: "Luồng ổn định đa năng", pillMain: "Gemini Flash", pillSub: "Latest", provider: "gemini", model: "gemini-flash-latest" },
    { id: "gemma-4-31b", label: "Gemma 4 31B IT", subtitle: "Mô hình mở hiệu năng cao", pillMain: "Gemma 4", pillSub: "31B", provider: "gemini", model: "gemma-4-31b-it" },
    { id: "claude-sonnet-4", label: "Claude Sonnet 4", subtitle: "Anthropic Browser Agent", pillMain: "Claude 4", pillSub: "Sonnet", provider: "anthropic", model: "claude-sonnet-4-20250514" },
    { id: "gpt-4.1-mini", label: "GPT-4.1 Mini", subtitle: "OpenAI Fast Agent", pillMain: "GPT-4.1", pillSub: "Mini", provider: "openai", model: "gpt-4.1-mini" },
    { id: "openrouter-multi", label: "OpenRouter Multi-Model", subtitle: "Định tuyến đa mô hình", pillMain: "OpenRouter", pillSub: "Auto", provider: "openrouter", model: "google/gemini-2.5-flash" }
  ],
  chat: [
    { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", pillMain: "Gemini 3.5", pillSub: "Flash", provider: "gemini", model: "gemini-3.5-flash" },
    { id: "gemini-3.1-pro", label: "Gemini 3.1 Pro", pillMain: "Gemini 3.1", pillSub: "Pro", provider: "gemini", model: "gemini-3.1-pro-preview" }
  ]
});

