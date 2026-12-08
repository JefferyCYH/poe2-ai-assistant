// SPDX-License-Identifier: GPL-3.0-only
import { type CliRunOptions, runCli } from "@pob4agents/pob2-cli";

export interface CliCapture {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CaptureCliOptions extends CliRunOptions {
  readonly stdin?: string | undefined;
}

/** Run the CLI in-process and collect what it writes. */
export async function captureCli(
  argv: readonly string[],
  options: CaptureCliOptions = {},
): Promise<CliCapture> {
  const { stdin, ...runOptions } = options;
  let stdout = "";
  let stderr = "";
  const code = await runCli(
    argv,
    {
      stdout: (chunk) => {
        stdout += chunk;
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
      ...(stdin !== undefined ? { readStdin: () => stdin } : {}),
    },
    runOptions,
  );
  return { code, stdout, stderr };
}
