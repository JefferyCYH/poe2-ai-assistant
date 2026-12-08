// SPDX-License-Identifier: GPL-3.0-only
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cxToCraftPriceBook } from "@pob4agents/analyzer";
import { AppError, EXIT_CODES, echoArg } from "@pob4agents/core";
import {
  type CraftEmulateHoverReport,
  type CraftEmulateSession,
  emulateApply,
  emulateDeserialize,
  emulateHover,
  emulateSerialize,
  emulateStart,
} from "@pob4agents/craft";
import { loadCraftEngine } from "../../../assets/data_loader.js";
import { parseIntFlag, parseSubFlags } from "../../args.js";
import { emitCommandOutput } from "../../output.js";
import type { CliCommandContext } from "../../types.js";
import {
  parseTrade2RealmFlag,
  resolveCliCxPriceBook,
  resolveDefaultLeagueForRealm,
} from "../trade/helpers.js";

function resolveSessionPath(ctx: CliCommandContext, raw?: string): string {
  if (raw !== undefined && raw.trim().length > 0) {
    return resolve(ctx.cwd, raw.trim());
  }
  return join(ctx.runtimeDir, "craft_emulate.json");
}

function saveSession(path: string, session: CraftEmulateSession): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, emulateSerialize(session), "utf8");
}

function loadSession(
  engine: ReturnType<typeof loadCraftEngine>,
  path: string,
): CraftEmulateSession {
  if (!existsSync(path)) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Emulate session file not found at '${path}'. Run 'pob2 craft emulate start --base <Base>' first.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return emulateDeserialize(engine, readFileSync(path, "utf8"));
}

function formatSessionMarkdown(session: CraftEmulateSession, header: string): string {
  const s = session.state;
  const prefixes = s.mods.filter((m) => m.affixSide === "prefix");
  const suffixes = s.mods.filter((m) => m.affixSide === "suffix");
  const lines: string[] = [
    `### ${header} — ${session.baseName} (ilvl ${session.ilvl}, ${s.rarity})`,
    `- 步数: ${session.stepCount} | 累计花费: **${session.totalSpentEx.toFixed(2)} Ex** | 词缀: ${prefixes.length}P/${suffixes.length}S`,
  ];
  if (prefixes.length > 0) {
    lines.push("- **前缀 (Prefixes):**");
    for (const m of prefixes) {
      const first = m.statText.split(/\r?\n/)[0] ?? m.statText;
      const tags = [
        `T${m.displayTier}`,
        `req=${m.requiredLevel}`,
        ...(m.fractured ? ["Fractured"] : []),
        ...(m.isDesecrated ? ["Desecrated"] : []),
      ].join(", ");
      lines.push(`  - ${first} (${tags})`);
    }
  }
  if (suffixes.length > 0) {
    lines.push("- **后缀 (Suffixes):**");
    for (const m of suffixes) {
      const first = m.statText.split(/\r?\n/)[0] ?? m.statText;
      const tags = [
        `T${m.displayTier}`,
        `req=${m.requiredLevel}`,
        ...(m.fractured ? ["Fractured"] : []),
        ...(m.isDesecrated ? ["Desecrated"] : []),
      ].join(", ");
      lines.push(`  - ${first} (${tags})`);
    }
  }
  if (prefixes.length === 0 && suffixes.length === 0) {
    lines.push("- 当前无词缀（白底）");
  }
  return lines.join("\n");
}

function formatHoverMarkdown(session: CraftEmulateSession, hover: CraftEmulateHoverReport): string {
  const om = hover.omens.length > 0 ? ` + ${hover.omens.join(" + ")}` : "";
  const pCount = session.state.mods.filter((m) => m.affixSide === "prefix").length;
  const sCount = session.state.mods.filter((m) => m.affixSide === "suffix").length;
  const lines: string[] = [
    `### PoE2 Emulate Hover — ${hover.lever}${om} on ${session.baseName} (${session.state.rarity} ${pCount}P/${sCount}S)`,
    `- 合法性: ${hover.isLegal ? "✅ 合法" : "❌ 不合法"} | 单步成本: ${hover.stepCostEx.toFixed(2)} Ex${hover.hitProbability !== null ? ` | 目标命中率: ${(hover.hitProbability * 100).toFixed(2)}%` : ""}`,
  ];
  if (hover.whittlingReport !== null) {
    lines.push(`- 削切预览: ${hover.whittlingReport.summary}`);
  }
  if (hover.removableMods.length > 0) {
    lines.push("- **可被移除词缀 (Removal targets):**");
    for (const m of hover.removableMods) {
      lines.push(
        `  - ${m.statText} [${m.affixSide === "prefix" ? "P" : "S"} T${m.displayTier}, req=${m.requiredLevel}] — 移除概率 ${(m.removeProbability * 100).toFixed(1)}%`,
      );
    }
  }
  for (const w of hover.warnings) {
    lines.push(`- [Note] ${w}`);
  }
  return lines.join("\n");
}

export async function runCraftEmulateCommand(
  ctx: CliCommandContext,
  args: readonly string[],
): Promise<number> {
  const [action, ...rest] = args;
  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  if (action === "start") {
    const parsed = parseSubFlags(
      rest,
      { strings: ["--base", "--ilvl", "--seed", "--session"] },
      "craft emulate start",
    );
    const base = parsed.strings.get("--base");
    if (base === undefined || base.trim().length === 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "craft emulate start requires --base <BaseName>.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const ilvl =
      parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", { min: 1, max: 100, fallback: 82 }) ??
      82;
    const seed = parseIntFlag(parsed.strings.get("--seed"), "--seed", { fallback: 42 }) ?? 42;
    const sessionPath = resolveSessionPath(ctx, parsed.strings.get("--session"));
    const session = emulateStart(engine, { base, ilvl, seed });
    saveSession(sessionPath, session);
    return emitCommandOutput(
      ctx,
      { ok: true, action: "start", sessionPath, session },
      formatSessionMarkdown(session, "PoE2 Craft Emulate Started"),
    );
  }

  if (action === "inspect") {
    const parsed = parseSubFlags(rest, { strings: ["--session"] }, "craft emulate inspect");
    const sessionPath = resolveSessionPath(ctx, parsed.strings.get("--session"));
    const session = loadSession(engine, sessionPath);
    return emitCommandOutput(
      ctx,
      { ok: true, action: "inspect", sessionPath, session },
      formatSessionMarkdown(session, "PoE2 Craft Emulate State"),
    );
  }

  if (action === "hover" || action === "apply") {
    const parsed = parseSubFlags(
      rest,
      {
        strings: ["--lever", "--quality", "--catalyst", "--session", "--realm", "--league"],
        multiples: ["--omen", "--want"],
      },
      `craft emulate ${action}`,
    );
    const lever = parsed.strings.get("--lever");
    if (lever === undefined || lever.trim().length === 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `craft emulate ${action} requires --lever <CurrencyName>.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const sessionPath = resolveSessionPath(ctx, parsed.strings.get("--session"));
    const session = loadSession(engine, sessionPath);
    const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
    const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
    const cxBook = await resolveCliCxPriceBook(ctx, league);
    const pb = cxToCraftPriceBook(cxBook);
    const quality = parseIntFlag(parsed.strings.get("--quality"), "--quality", { min: 0, max: 20 });
    const catalyst = parsed.strings.get("--catalyst")?.trim();
    const omens = parsed.multiples.get("--omen") ?? [];
    const targetMods = parsed.multiples.get("--want") ?? [];

    if (action === "hover") {
      const hover = emulateHover(engine, session, {
        lever,
        omens,
        ...(quality !== undefined ? { quality } : {}),
        ...(catalyst !== undefined && catalyst.length > 0 ? { catalyst } : {}),
        ...(targetMods.length > 0 ? { targetMods } : {}),
        priceBook: pb,
      });
      return emitCommandOutput(
        ctx,
        { ...hover, action: "hover", sessionPath },
        formatHoverMarkdown(session, hover),
      );
    }

    const applied = emulateApply(engine, session, {
      lever,
      omens,
      ...(quality !== undefined ? { quality } : {}),
      ...(catalyst !== undefined && catalyst.length > 0 ? { catalyst } : {}),
      ...(targetMods.length > 0 ? { targetMods } : {}),
      priceBook: pb,
    });
    saveSession(sessionPath, applied.session);
    const md = `${formatSessionMarkdown(applied.session, `PoE2 Craft Emulate Step #${applied.entry.step}`)}\n- 动作: ${applied.entry.lever}${applied.entry.omens.length > 0 ? ` + ${applied.entry.omens.join(" + ")}` : ""} (${applied.entry.costEx.toFixed(2)} Ex)${applied.entry.addedMods.length > 0 ? `\n- 新增词缀: ${applied.entry.addedMods.join("; ")}` : ""}${applied.entry.removedMods.length > 0 ? `\n- 移除词缀: ${applied.entry.removedMods.join("; ")}` : ""}`;
    return emitCommandOutput(
      ctx,
      { ok: true, action: "apply", sessionPath, entry: applied.entry, session: applied.session },
      md,
    );
  }

  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    action === undefined
      ? "Missing emulate action. Expected one of: start, hover, apply, inspect."
      : `Unknown emulate action '${echoArg(action)}'. Expected one of: start, hover, apply, inspect.`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}
