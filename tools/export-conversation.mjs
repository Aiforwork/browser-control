// tools/export-conversation.mjs - export a JSONL transcript into full/readable JSON.
//
// Usage:
//   node tools/export-conversation.mjs <source.jsonl> <destination-dir>
//   EXPORT_SOURCE=... EXPORT_DEST=... node tools/export-conversation.mjs
//
// This is a local developer utility. It is intentionally outside lib/ and is
// never shipped with the extension.

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const srcPath = process.env.EXPORT_SOURCE || process.argv[2] || "";
const destDir = process.env.EXPORT_DEST || process.argv[3] || "";

if (!srcPath || !destDir) {
  console.error("Usage: node tools/export-conversation.mjs <source.jsonl> <destination-dir>");
  process.exit(2);
}
if (!fs.existsSync(srcPath)) {
  console.error(`Source not found: ${srcPath}`);
  process.exit(2);
}

const destFullJson = path.join(destDir, "conversation_transcript_full.json");
const destReadableJson = path.join(destDir, "conversation_history_readable.json");
const destManifestJson = path.join(destDir, "conversation_manifest.json");

async function exportTranscript() {
  fs.mkdirSync(destDir, { recursive: true });

  const fileStream = fs.createReadStream(srcPath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

  const allEntries = [];
  const readableEntries = [];

  let count = 0;
  let userTurns = 0;
  let modelTurns = 0;
  let toolCallsCount = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      allEntries.push(obj);
      count++;

      if (obj.source === "USER_EXPLICIT" || obj.type === "USER_INPUT") userTurns++;
      if (obj.type === "PLANNER_RESPONSE") modelTurns++;

      const readable = {
        step_index: obj.step_index,
        created_at: obj.created_at,
        source: obj.source,
        type: obj.type,
        status: obj.status,
      };

      if (obj.content !== undefined) readable.content = obj.content;
      if (obj.thinking) readable.thinking = obj.thinking;
      if (obj.tool_calls && obj.tool_calls.length > 0) {
        toolCallsCount += obj.tool_calls.length;
        readable.tool_calls = obj.tool_calls.map((tc) => ({
          name: tc.name || tc.tool_name,
          args: tc.args || tc.arguments,
        }));
      }
      if (obj.media && obj.media.length > 0) readable.media = obj.media;

      readableEntries.push(readable);
    } catch (e) {
      console.error("Error parsing line:", e.message);
    }
  }

  console.log(`Parsed ${count} steps. Writing full JSON...`);
  fs.writeFileSync(destFullJson, JSON.stringify(allEntries, null, 2), "utf8");
  const fullStats = fs.statSync(destFullJson);
  console.log(`Wrote full JSON to: ${destFullJson} (${(fullStats.size / 1024 / 1024).toFixed(2)} MB)`);

  console.log("Writing readable JSON...");
  fs.writeFileSync(destReadableJson, JSON.stringify(readableEntries, null, 2), "utf8");
  const readStats = fs.statSync(destReadableJson);
  console.log(`Wrote readable JSON to: ${destReadableJson} (${(readStats.size / 1024 / 1024).toFixed(2)} MB)`);

  const manifest = {
    exported_at: new Date().toISOString(),
    conversation_id: path.basename(path.resolve(destDir)),
    source_file: path.resolve(srcPath),
    total_steps: count,
    user_inputs: userTurns,
    model_turns: modelTurns,
    tool_calls: toolCallsCount,
    summary: "Exported conversation transcript.",
    files: [
      {
        path: destFullJson,
        size_bytes: fullStats.size,
        description: "Raw transcript with all tool calls, thinking, outputs, system messages, and media refs",
      },
      {
        path: destReadableJson,
        size_bytes: readStats.size,
        description: "Compact readable conversation history",
      },
    ],
  };

  fs.writeFileSync(destManifestJson, JSON.stringify(manifest, null, 2), "utf8");
  console.log(`Wrote manifest to: ${destManifestJson}`);
}

exportTranscript().catch((err) => {
  console.error("Export failed:", err);
  process.exit(1);
});
