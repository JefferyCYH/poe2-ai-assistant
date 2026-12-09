// SPDX-License-Identifier: GPL-3.0-only
import { createHash } from "node:crypto";
import {
  ensureSlotRedTextGate,
  recordSlotRedTextAck,
  resolveSlotRedTextGateWarning,
} from "@pob4agents/analyzer";
import { GAME_ID, isRecord, readNonBlankString } from "@pob4agents/core";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import type { DaemonRpcHost } from "../types.js";
import { requireBridgePool } from "./engine.js";

export function registerRingUpgradeHandler(host: DaemonRpcHost): void {
  host.registerRpcHandler("ring_upgrade", async (params) => {
    const target = normalizeSlotName(readNonBlankString(params, "target"));
    const slot = params.slot === "Ring 2" ? "Ring 2" : "Ring 1"; // RPC schema validates both names.
    return requireBridgePool(host).runOnSlot(target, async (client) => {
      const rec = host.requireLoadedSlot(target);
      await host.ensureSlotRehydrated(target, client);
      // Pin the search and evaluation to the same build without returning its share code.
      const snapshot = createHash("sha256")
        .update(rec.committedCode ?? "")
        .digest("hex");
      const stamp = {
        game: GAME_ID,
        target,
        slot,
        rev: rec.rev,
        snapshot: `${rec.rev}:${snapshot}`,
      };
      if (typeof params.snapshot === "string" && params.snapshot !== stamp.snapshot) {
        return { ...stamp, status: "build_changed" };
      }
      const gate = await ensureSlotRedTextGate(rec, client);
      recordSlotRedTextAck(rec, gate, readNonBlankString(params, "red_text_ack"));
      const warning = resolveSlotRedTextGateWarning(rec, gate);
      const items = Array.isArray(params.items)
        ? params.items.flatMap((item: unknown) =>
            isRecord(item) && typeof item.id === "string" && typeof item.itemText === "string"
              ? [{ id: item.id, itemText: item.itemText }]
              : [],
          )
        : [];
      if (warning !== null) return { ...stamp, status: "build_unverified", warnings: [warning] };
      const evaluation = await client.call("trade_eval_items", {
        slotName: slot,
        items,
        includeRingConstraints: true,
      });
      const warnings: string[] = [];
      if (gate.required) warnings.push("Build has acknowledged PoB red-text limitations.");
      let queryJson: unknown;
      if (params.generate_query === true) {
        try {
          const query = await client.call("trade_generate_query", {
            slotName: slot,
            league: readNonBlankString(params, "league"),
          });
          queryJson = query.queryJson;
        } catch {
          warnings.push("PoB could not generate a weighted search; using a basic ring search.");
        }
      }
      return { ...stamp, status: "ready", evaluation, queryJson, warnings };
    });
  });
}
