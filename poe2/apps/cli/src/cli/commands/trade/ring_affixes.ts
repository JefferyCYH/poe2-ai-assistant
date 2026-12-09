// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, echoArg, foldHan, normalizeLookupKey } from "@pob4agents/core";
import { translateExactZhTarget } from "@pob4agents/craft";

// International /api/trade2/data/stats explicit entries. Keep a small, verified set so
// offline previews do not need a network lookup or the (partial) tablet metadata snapshot.
const INTL_RING_STATS = [
  ["maximum Life", 3299347043, ""],
  ["maximum Mana", 1050105434, ""],
  ["Fire Resistance", 3372524247, "%"],
  ["Cold Resistance", 4220027924, "%"],
  ["Lightning Resistance", 1671376347, "%"],
  ["Chaos Resistance", 2923486259, "%"],
  ["all Elemental Resistances", 2901986750, "%"],
  ["Strength", 4080418644, ""],
  ["Dexterity", 3261801346, ""],
  ["Intelligence", 328541901, ""],
] as const;

const BY_NAME = new Map(INTL_RING_STATS.map((stat) => [normalizeLookupKey(stat[0]), stat]));
const MINIMUM_CLAUSE = /^(.+?)\s*(?:>=|≥|至少|不低于)\s*\+?(\d+)\s*(%?)$/u;
const MAX_FILTERS = 6;

export interface RingAffixFilter {
  readonly name: string;
  readonly statId: string;
  readonly min: number;
  readonly unit: "" | "%";
}

function invalidWant(message: string, hint?: string): never {
  throw new AppError("POE2-INVALID-ARGS", "InvalidArgs", message, {
    exitCode: EXIT_CODES.INVALID_ARGS,
    ...(hint === undefined ? {} : { hint }),
  });
}

/** Parse the entire argument or fail before issuing a market query. No fuzzy ranking. */
export function parseIntlRingWants(wants: readonly string[]): RingAffixFilter[] {
  const clauses = wants.flatMap((want) => foldHan(want.normalize("NFKC")).split(/[,;、]/u));
  if (clauses.length > MAX_FILTERS) {
    invalidWant(`--want 最多接受 ${MAX_FILTERS} 个词条下限。`);
  }
  const filters: RingAffixFilter[] = [];
  for (const raw of clauses) {
    const match = MINIMUM_CLAUSE.exec(raw.trim());
    if (match === null) {
      invalidWant(
        `无法解析 --want 条件 ${JSON.stringify(echoArg(raw))}。`,
        '请写成「词条至少数字」，例如 --want "血量至少100，火抗至少30%"。',
      );
    }
    const name = (match[1] ?? "").trim();
    const key = normalizeLookupKey(translateExactZhTarget(name) ?? name);
    if (["抗性", "元素抗性", "抗", "resistance", "elemental resistance"].includes(key)) {
      invalidWant(
        `--want 中的「${name}」不够明确。`,
        "请选择火抗、冰抗、电抗、混沌抗性，或明确指定「全元素抗性」词缀。",
      );
    }
    if (key === "spirit") {
      invalidWant(
        "国际服有多个同名的 Spirit 词条 ID，--want 不会自动选。",
        "请使用含准确 stat ID 的 --query。",
      );
    }
    const stat = BY_NAME.get(key);
    if (stat === undefined) {
      invalidWant(
        `--want 不支持词条 ${JSON.stringify(echoArg(name))}。`,
        "支持最大生命、最大魔力、火/冰/电/混沌抗性、全元素抗性、力量、敏捷、智慧；其他词条可用 --query。",
      );
    }
    const [english, id, unit] = stat;
    const min = Number(match[2]);
    if (match[3] === "%" && unit === "") {
      invalidWant(`--want 的 ${english} 是固定数值，不接受百分比。`);
    }
    if (!Number.isSafeInteger(min) || min < 1 || min > (unit === "%" ? 100 : 100_000)) {
      invalidWant(
        `--want 的 ${english} 下限必须是 1 至 ${unit === "%" ? "100%" : "100000"} 的整数。`,
      );
    }
    const statId = `explicit.stat_${id}`;
    if (filters.some((filter) => filter.statId === statId)) {
      invalidWant(`--want 重复指定了 ${english}，请只保留一个下限。`);
    }
    filters.push({ name: english, statId, min, unit });
  }
  return filters;
}
