import { spawnSync } from "node:child_process";

const TOOL_NAMES = ["pdftotext", "pdftoppm", "pdfinfo", "qpdf"] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

const HINTS: Record<ToolName, string> = {
  pdftotext: "install poppler",
  pdftoppm: "install poppler",
  pdfinfo: "install poppler",
  qpdf: "install qpdf, or run under `nix shell nixpkgs#qpdf -c ...`",
};

const MAX_TOOL_OUTPUT_BYTES = 256 * 1024 * 1024;

export class MissingToolError extends Error {
  readonly tool: ToolName;

  constructor(tool: ToolName) {
    super(
      `the oracle needs \`${tool}\` on PATH, but it was not found (${HINTS[tool]})`
    );
    this.name = "MissingToolError";
    this.tool = tool;
  }
}

export const runTool = (tool: ToolName, args: readonly string[]) => {
  const result = spawnSync(tool, args, {
    encoding: "utf-8",
    maxBuffer: MAX_TOOL_OUTPUT_BYTES,
  });

  if (result.error) {
    if ("code" in result.error && result.error.code === "ENOENT") {
      throw new MissingToolError(tool);
    }

    throw result.error;
  }

  const toolResult: ToolResult = {
    status: result.status ?? -1,
    stdout: result.stdout,
    stderr: result.stderr,
  };

  return toolResult;
};

export const runToolOrThrow = (tool: ToolName, args: readonly string[]) => {
  const result = runTool(tool, args);

  if (result.status !== 0) {
    throw new Error(
      `${tool} ${args.join(" ")} exited with ${result.status}: ${result.stderr.trim()}`
    );
  }

  return result.stdout;
};

export const assertToolsAvailable = () => {
  for (const tool of TOOL_NAMES) {
    runTool(tool, ["--version"]);
  }
};
