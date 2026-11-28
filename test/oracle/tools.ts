import { spawnSync } from "node:child_process";

export type ToolName = "pdftotext" | "pdftoppm" | "pdfinfo" | "qpdf";

export type ToolResult = { readonly status: number; readonly stdout: string; readonly stderr: string };

const HINTS: Record<ToolName, string> = {
  pdftotext: "install poppler",
  pdftoppm: "install poppler",
  pdfinfo: "install poppler",
  qpdf: "install qpdf, or run under `nix shell nixpkgs#qpdf -c ...`",
};

export class MissingToolError extends Error {
  readonly tool: ToolName;
  constructor(tool: ToolName) {
    super(`the oracle needs \`${tool}\` on PATH, but it was not found (${HINTS[tool]})`);
    this.tool = tool;
  }
}

export function runTool(tool: ToolName, args: readonly string[]): ToolResult {
  const result = spawnSync(tool, args, { encoding: "utf8", maxBuffer: 256 << 20 });
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === "ENOENT") throw new MissingToolError(tool);
    throw result.error;
  }
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

export function runToolOrThrow(tool: ToolName, args: readonly string[]): string {
  const result = runTool(tool, args);
  if (result.status !== 0) throw new Error(`${tool} ${args.join(" ")} exited with ${result.status}: ${result.stderr.trim()}`);
  return result.stdout;
}

export function assertToolsAvailable(): void {
  for (const tool of Object.keys(HINTS) as ToolName[]) runTool(tool, ["--version"]);
}
