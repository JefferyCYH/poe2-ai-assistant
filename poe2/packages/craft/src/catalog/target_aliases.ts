// SPDX-License-Identifier: GPL-3.0-only
import { foldHan, ownValue } from "@pob4agents/core";

export const ZH_TARGET_ALIASES: Readonly<Record<string, string>> = {
  法术伤害: "Spell Damage",
  法術傷害: "Spell Damage",
  施法速度: "Cast Speed",
  闪电法术技能: "Lightning Spell Skills",
  火焰法术技能: "Fire Spell Skills",
  冰霜法术技能: "Cold Spell Skills",
  混沌法术技能: "Chaos Spell Skills",
  法术技能等级: "Spell Skills",
  所有技能等级: "Level of all",
  最大生命: "maximum Life",
  最大魔力: "maximum Mana",
  最大能量护盾: "maximum Energy Shield",
  能量护盾: "Energy Shield",
  火焰抗性: "Fire Resistance",
  冰霜抗性: "Cold Resistance",
  闪电抗性: "Lightning Resistance",
  混沌抗性: "Chaos Resistance",
  全元素抗性: "all Elemental Resistances",
  移动速度: "Movement Speed",
  攻击速度: "Attack Speed",
  暴击率: "Critical Hit Chance",
  暴击伤害: "Critical Damage Bonus",
  精魂: "Spirit",
  投射物速度: "Projectile Speed",
  弓类技能: "Bow Skills",
  投射物技能: "Projectile Skills",
  物理伤害: "Physical Damage",
};

// Exact only: short aliases like 生命 must not match 生命回复 (life recovery).
const SHORT_TARGET_ALIASES: Readonly<Record<string, string>> = {
  血量: "maximum Life",
  生命: "maximum Life",
  蓝量: "maximum Mana",
  魔力: "maximum Mana",
  火抗: "Fire Resistance",
  冰抗: "Cold Resistance",
  电抗: "Lightning Resistance",
  雷抗: "Lightning Resistance",
  混沌抗: "Chaos Resistance",
  混抗: "Chaos Resistance",
  全元素抗: "all Elemental Resistances",
  冷抗: "Cold Resistance",
  冰冷抗性: "Cold Resistance",
  力量: "Strength",
  敏捷: "Dexterity",
  智慧: "Intelligence",
  智力: "Intelligence",
};

/** Translate a whole modifier name, never substring-match or guess at a market filter. */
export function translateExactZhTarget(name: string): string | undefined {
  const normalized = foldHan(name.normalize("NFKC").trim());
  return ownValue(SHORT_TARGET_ALIASES, normalized) ?? ownValue(ZH_TARGET_ALIASES, normalized);
}
