// SPDX-License-Identifier: GPL-3.0-only
import type { CliCommandRegistry } from "../types.js";
import { registerAblateCommands } from "./builds/ablate.js";
import { registerBuildIoCommands } from "./builds/build_io.js";
import { registerCompareDiffCommands } from "./builds/compare_diff.js";
import { registerImportCommand } from "./builds/import_cmd.js";
import { registerInspectCommands } from "./builds/inspect.js";
import { registerRebalanceCommands } from "./builds/rebalance.js";
import { registerTreeCommands } from "./builds/tree.js";
import { registerVerifyCommands } from "./builds/verify.js";
import { registerWhatIfCommands } from "./builds/what_if.js";
import { registerCookbookCommands } from "./cookbook.js";
import { registerCoreCommands } from "./core.js";
import { registerCraftCommands } from "./craft/craft.js";
import { registerItemCommands } from "./craft/item.js";
import { registerRegexAndRelicCommands } from "./craft/regex_relic.js";
import { registerRuneInstillCommands } from "./craft/rune_instill.js";
import { registerTabletCommands } from "./craft/tablet.js";
import { registerGroundAndDataCommands } from "./ground_data.js";
import { registerKnowledgeCommands } from "./knowledge.js";
import { registerLifecycleCommands } from "./lifecycle.js";
import { DefaultCommandRegistry } from "./registry.js";
import { registerUpgradeCommands } from "./trade/ring_upgrade.js";
import { registerTradeCommands } from "./trade/trade.js";

export { registerAblateCommands } from "./builds/ablate.js";
export { registerBuildIoCommands } from "./builds/build_io.js";
export { registerCompareDiffCommands } from "./builds/compare_diff.js";
export { registerImportCommand } from "./builds/import_cmd.js";
export { registerInspectCommands } from "./builds/inspect.js";
export { registerRebalanceCommands } from "./builds/rebalance.js";
export { registerTreeCommands } from "./builds/tree.js";
export { registerVerifyCommands } from "./builds/verify.js";
export { registerWhatIfCommands } from "./builds/what_if.js";
export { registerCookbookCommands } from "./cookbook.js";
export { registerCoreCommands } from "./core.js";
export { registerCraftCommands } from "./craft/craft.js";
export { registerItemCommands } from "./craft/item.js";
export { registerRegexAndRelicCommands } from "./craft/regex_relic.js";
export { registerRuneInstillCommands } from "./craft/rune_instill.js";
export { registerTabletCommands } from "./craft/tablet.js";
export { registerGroundAndDataCommands } from "./ground_data.js";
export { registerKnowledgeCommands } from "./knowledge.js";
export { registerLifecycleCommands } from "./lifecycle.js";
export { DefaultCommandRegistry } from "./registry.js";
export { registerTradeCommands } from "./trade/trade.js";

/**
 * Create the complete Stage 2B PoE2 CLI command registry with all domain command groups.
 */
export function createDefaultCommandRegistry(): CliCommandRegistry {
  const registry = new DefaultCommandRegistry();
  registerCoreCommands(registry);
  registerLifecycleCommands(registry);
  registerBuildIoCommands(registry);
  registerImportCommand(registry);
  registerInspectCommands(registry);
  registerCompareDiffCommands(registry);
  registerTreeCommands(registry);
  registerWhatIfCommands(registry);
  registerVerifyCommands(registry);
  registerAblateCommands(registry);
  registerItemCommands(registry);
  registerCraftCommands(registry);
  registerRuneInstillCommands(registry);
  registerRebalanceCommands(registry);
  registerTabletCommands(registry);
  registerRegexAndRelicCommands(registry);
  registerTradeCommands(registry);
  registerUpgradeCommands(registry);
  registerGroundAndDataCommands(registry);
  registerKnowledgeCommands(registry);
  registerCookbookCommands(registry);
  return registry;
}
