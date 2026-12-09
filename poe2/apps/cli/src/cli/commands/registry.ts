// SPDX-License-Identifier: GPL-3.0-only
import { CLI_NAME } from "@pob4agents/core";
import type { CliCommandDef, CliCommandRegistry } from "../types.js";

const COMMAND_GROUPS: ReadonlyArray<{
  readonly title: string;
  readonly names: readonly string[];
}> = [
  {
    title: "Build I/O & Daemon Lifecycle",
    names: [
      "load",
      "import",
      "export",
      "notes",
      "undo",
      "redo",
      "status",
      "stop",
      "serve",
      "bootstrap",
      "update",
    ],
  },
  {
    title: "Build Inspection, Audit, Compare & What-If",
    names: [
      "summary",
      "diagnose",
      "audit",
      "compare",
      "diff",
      "items",
      "skills",
      "tree",
      "config",
      "what-if",
      "verify",
      "ablate",
    ],
  },
  {
    title: "Items, Crafting, Runes, Instills & Rebalance",
    names: ["item", "craft", "rune", "instill", "fix-gaps", "spirit"],
  },
  {
    title: "Endgame Tablets, Regex, Relics & Trade2 (securable)",
    names: ["tablet", "regex", "relic", "trade", "upgrade"],
  },
  {
    title: "Offline Mechanics Grounding & Encyclopedia",
    names: ["ground", "data", "knowledge", "cookbook"],
  },
  {
    title: "Core, Locale & Agent Setup",
    names: ["help", "version", "about", "lang", "changelog", "assets", "setup"],
  },
];

export class DefaultCommandRegistry implements CliCommandRegistry {
  private readonly commands = new Map<string, CliCommandDef>();

  register(def: CliCommandDef): void {
    // A second definition under one name would silently replace the first.
    if (this.commands.has(def.name)) {
      throw new Error(`CLI command '${def.name}' is registered twice.`);
    }
    this.commands.set(def.name, def);
  }

  get(name: string): CliCommandDef | undefined {
    return this.commands.get(name);
  }

  list(includeHidden = false): readonly CliCommandDef[] {
    return [...this.commands.values()]
      .filter((def) => includeHidden || def.hidden !== true)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  formatBriefHelp(version: string): string {
    const visible = this.list(false);
    const lines: string[] = [
      `${CLI_NAME} ${version} (poe2) — Headless Path of Exile 2 (0.5.5+) CLI`,
      "Global: [--json] [--compact] [--fields <p1,p2>] [--section <s1,s2>] [--out <file>] [--offline] [--quiet|-q] [-V|--version] [-h|--help]",
      "Input Guard (#TG-TS1): >4,096-char bare inline strings rejected; pass --clipboard, @<file>, or '-' (stdin).",
      "Trade2 Lock: all tablet/trade/upgrade queries hard-lock status.option='securable' (Instant Buyout only; --status/--cookie/--poesessid forbidden).",
      "",
      "Commands:",
    ];

    const rows: Array<readonly [string, string]> = [];
    for (const def of visible) {
      if (def.subcommands !== undefined && def.subcommands.length > 0) {
        for (const sub of def.subcommands) {
          rows.push([`${def.name} ${sub.name}`, sub.usage]);
        }
      } else {
        rows.push([def.name, def.usage]);
      }
    }

    const pad = rows.reduce((max, [name]) => Math.max(max, name.length), 16);
    for (const [label, usage] of rows) {
      lines.push(`  ${label.padEnd(pad)}  ${usage}`);
    }
    return lines.join("\n");
  }

  formatFullHelp(version: string): string {
    const visible = this.list(false);
    const byName = new Map(visible.map((d) => [d.name, d]));
    const pad = visible.reduce((max, def) => Math.max(max, def.name.length), 12);
    const lines: string[] = [
      `${CLI_NAME} ${version} (poe2) — Headless Path of Exile 2 CLI`,
      "",
      "Usage:",
      `  ${CLI_NAME} [global options] <command> [command options]`,
      "",
      "Global Options:",
      "  --json              Emit machine-readable JSON envelope",
      "  --compact           Emit compact single-line JSON (with --json)",
      "  --fields <paths>    Comma-separated case-insensitive dot-path projection",
      "  --section <names>   Comma-separated top-level section filter",
      "  --out, -o <file>    Write output to file instead of stdout",
      "  --offline           Skip network update and live market checks",
      "  --quiet, -q         Suppress startup changelog notices",
      "  -V, --version       Show CLI version",
      "  -h, --help          Show help message",
    ];

    const emitted = new Set<string>();
    for (const group of COMMAND_GROUPS) {
      const members = group.names
        .map((n) => byName.get(n))
        .filter((d): d is CliCommandDef => d !== undefined);
      if (members.length === 0) {
        continue;
      }
      lines.push("", `${group.title}:`);
      for (const def of members) {
        emitted.add(def.name);
        lines.push(`  ${def.name.padEnd(pad)}  ${def.summary}`);
      }
    }

    const extra = visible.filter((d) => !emitted.has(d.name));
    if (extra.length > 0) {
      lines.push("", "Other Commands:");
      for (const def of extra) {
        lines.push(`  ${def.name.padEnd(pad)}  ${def.summary}`);
      }
    }

    lines.push("");
    lines.push(
      `Tip: run '${CLI_NAME} help --brief' for a full subcommand cheat-sheet, or '${CLI_NAME} help <command>' for details.`,
    );
    return lines.join("\n");
  }

  formatCommandHelp(topic: readonly string[], version: string): string | null {
    const head = topic[0];
    if (head === undefined) {
      return this.formatFullHelp(version);
    }
    const def = this.commands.get(head);
    if (def === undefined) {
      return null;
    }
    const subName = topic[1];
    if (subName !== undefined && def.subcommands !== undefined) {
      const sub = def.subcommands.find((s) => s.name === subName);
      if (sub === undefined) {
        return null;
      }
      return [
        `${CLI_NAME} ${def.name} ${sub.name} — ${sub.summary}`,
        "",
        "Usage:",
        `  ${CLI_NAME} ${def.name} ${sub.name} ${sub.usage}`,
      ].join("\n");
    }

    const lines = [
      `${CLI_NAME} ${def.name} — ${def.summary}`,
      "",
      "Usage:",
      `  ${CLI_NAME} ${def.name} ${def.usage}`,
    ];
    if (def.subcommands !== undefined && def.subcommands.length > 0) {
      lines.push("", "Subcommands:");
      const pad = def.subcommands.reduce((max, s) => Math.max(max, s.name.length), 10);
      for (const sub of def.subcommands) {
        lines.push(`  ${sub.name.padEnd(pad)}  ${sub.summary}`);
      }
    }
    return lines.join("\n");
  }
}
