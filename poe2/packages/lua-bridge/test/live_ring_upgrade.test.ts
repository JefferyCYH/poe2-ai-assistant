// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isRecord, isUnknownArray, readOptionalNumber, xmlToShareCode } from "@pob4agents/core";
import { BridgeClient, isValidEngineDir } from "@pob4agents/lua-bridge";

const engineDir = [process.env.POB2_ENGINE_DIR, process.env.POB2_ROOT].find(
  (dir) => dir && isValidEngineDir(dir),
);

function ringText(level: number, mod: string): string {
  return `Rarity: RARE
Smoke Test Ring
Ruby Ring
LevelReq: ${level}
Implicits: 1
+20% to Fire Resistance
${mod}`;
}

const build = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="2" ascendClassId="1" nodes="50459,13828,1140,56651,38143"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" slot="Weapon 1" mainActiveSkill="1">
    <Gem nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: RARE
Tempest Bow
Gemini Bow
Quality: 20
Implicits: 0
Adds 20 to 40 Physical Damage
</Item>
    <Item id="2">${ringText(18, "+25% to Fire Resistance\n+140 to Dexterity")}</Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Ring 1" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1" title="Default">
    <Input name="customMods" string="+20 to all Attributes"/>
  </ConfigSet></Config>
</PathOfBuilding2>`;

test("real PoB ring swap checks effective resistance and equip requirements without editing the build", async (t) => {
  if (!engineDir) return t.skip("No real PoB engine in POB2_ENGINE_DIR or POB2_ROOT.");
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-live-ring-"));
  const client = new BridgeClient({ engineDir, runtimeDir, slotName: "live-ring", lang: "en" });
  t.after(async () => {
    await client.close();
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  });
  const started = await client.start();
  assert.equal(started.ok, true, started.ok ? undefined : started.error.message);
  await client.call("import_code", { code: xmlToShareCode(build), mode: "replace" });
  const baseline = await client.call("export_code", {});
  assert.equal(typeof baseline.code, "string");
  const reply = await client.call("trade_eval_items", {
    slotName: "Ring 1",
    includeRingConstraints: true,
    items: [
      { id: "loses-resistance", itemText: ringText(18, "+100 to maximum Life\n+140 to Dexterity") },
      { id: "loses-dexterity", itemText: ringText(18, "+100 to maximum Life") },
      { id: "above-level", itemText: ringText(99, "+100 to maximum Life") },
      { id: "unknown-mod", itemText: ringText(18, "+100 to imaginary rating") },
    ],
  });
  assert.equal(reply.characterLevel, 90);
  assert.ok(isRecord(reply.before) && isUnknownArray(reply.results), JSON.stringify(reply));
  const [life, lowDex, highLevel, unknown] = reply.results;
  assert.ok(isRecord(life) && life.valid === true && isRecord(life.after), JSON.stringify(reply));
  for (const stats of [reply.before, life.after]) {
    for (const key of [
      "FireResist",
      "ColdResist",
      "LightningResist",
      "ChaosResist",
      "Str",
      "Dex",
      "Int",
    ]) {
      assert.equal(typeof stats[key], "number", `${key}: ${JSON.stringify(stats)}`);
    }
  }
  assert.equal(Number(reply.before.FireResist) - Number(life.after.FireResist), 25);
  assert.ok((readOptionalNumber(life, "ehpPct") ?? 0) > 0, JSON.stringify(life));
  assert.ok(
    isRecord(highLevel) && highLevel.reason === "level_requirement",
    JSON.stringify(highLevel),
  );
  assert.ok(isRecord(lowDex) && lowDex.reason === "attribute_requirement", JSON.stringify(lowDex));
  assert.ok(isRecord(unknown) && unknown.reason === "unparsed_mod", JSON.stringify(unknown));
  const generated = await client.call("trade_generate_query", {
    slotName: "Ring 1",
    league: "Standard",
  });
  const queryJson = generated.queryJson;
  assert.equal(typeof queryJson, "string");
  const body: unknown = JSON.parse(String(queryJson));
  assert.ok(isRecord(body) && isRecord(body.query) && isUnknownArray(body.query.stats));
  const [weighted] = body.query.stats;
  assert.ok(isRecord(weighted) && weighted.type === "weight");
  assert.ok(isUnknownArray(weighted.filters) && weighted.filters.length > 0);
  assert.equal((await client.call("export_code", {})).code, baseline.code);
});
