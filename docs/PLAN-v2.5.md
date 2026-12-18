# Plan v2.5 — OTel GenAI export offline

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai + live verify**.
Liên quan: T29 trong `agents/tasks.json`; research OTel GenAI 2026.

## 1. Mục tiêu

Cho trace hiện có một định dạng chuẩn để đưa vào observability backend mà
**không gửi dữ liệu ra ngoài** và **không thêm quyền Chrome**.

- Mỗi tool call → một OTel span.
- Có `gen_ai.tool.name`, `gen_ai.tool.call.id`, latency, status, generation,
  retry.
- Không có args/result/text/URL/cookie/token; export là JSON offline.
- Không thay đổi tool surface (vẫn 40 tool).

## 2. Thiết kế

`ToolTrace.otel({ clientId, limit })` tạo:

```json
{
  "resourceSpans": [{
    "resource": {"attributes": [
      {"key":"service.name","value":{"stringValue":"opencode-browser-control"}},
      {"key":"telemetry.sdk.language","value":{"stringValue":"javascript"}}
    ]},
    "scopeSpans": [{
      "scope": {"name":"opencode.browser-control"},
      "spans": [{
        "traceId":"<32 hex>",
        "spanId":"<16 hex>",
        "name":"tool.click",
        "kind":1,
        "startTimeUnixNano":"...",
        "endTimeUnixNano":"...",
        "attributes":[
          {"key":"gen_ai.operation.name","value":{"stringValue":"execute_tool"}},
          {"key":"gen_ai.tool.name","value":{"stringValue":"click"}},
          {"key":"gen_ai.tool.call.id","value":{"stringValue":"..."}},
          {"key":"browser.snapshot_generation","value":{"intValue":"4"}},
          {"key":"tool.retry_attempts","value":{"intValue":"2"}}
        ],
        "status":{"code":1}
      }]
    }]
  }]
}
```

- `traceId`/`spanId` là FNV-1a deterministic, không phải crypto; đủ để correlate
  trong một trace local.
- Lỗi: `status.code=2`, `status.message=<E_*>` + event `exception`.
- `trace` tool tự nó bị loại khỏi span để tránh self-noise.
- API: `chrome_page { action:"trace_otel", traceLimit:100 }`.

## 3. Acceptance

- [x] có `resourceSpans/scopeSpans/spans`.
- [x] span có tool, latency, status, generation, retry.
- [x] không args/result/text/URL/cookie/token.
- [x] export offline, không gửi telemetry, không thêm quyền.
- [x] test shape + redaction.

## 4. Kết quả

- `test/unit/trace.test.mjs`: OTel shape/status/redaction.
- `test/unit/tools-trace.test.mjs`: action `otel`.
- **187 test**, gate 12/12.
- Live v2.5: **13/13**, `trace_otel` 2 span, traceId 32 hex.
- Package: `dist/opencode-browser-control-v2.5.0.zip`.
