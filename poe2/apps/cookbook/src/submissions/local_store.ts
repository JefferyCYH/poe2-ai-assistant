// SPDX-License-Identifier: GPL-3.0-only
import { createHmac, randomBytes } from "node:crypto";
import { mkdir, open } from "node:fs/promises";
import path from "node:path";
import type { CookbookOverlapWarning } from "@pob4agents/core";
import type { CookbookSubmissionV2 } from "@pob4agents/schema";

export type SubmissionRecordStatus = "queued_local" | "bridged_github";
export type SubmissionBridgeState = "disabled" | "bridged" | "fallback";

export interface StoredSubmissionRecord extends CookbookSubmissionV2 {
  readonly recordType: "submission";
  readonly schemaVersion: 2;
  readonly submissionId: string;
  readonly receivedAt: string;
  readonly status: SubmissionRecordStatus;
  readonly bridgeState?: SubmissionBridgeState | undefined;
  readonly clientIpHash?: string | undefined;
  readonly user_id_hash?: string | undefined;
  readonly overlapWarnings?: readonly CookbookOverlapWarning[] | undefined;
}

export interface StoredBridgeUpdateRecord {
  readonly recordType: "bridge_update";
  readonly submissionId: string;
  readonly updatedAt: string;
  readonly status: SubmissionRecordStatus;
  readonly bridgeState: "bridged" | "fallback";
  readonly issueNumber?: number | undefined;
  readonly issueUrl?: string | undefined;
  readonly bridgeError?: string | undefined;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function generateSubmissionId(nowMs: number, entropy?: Buffer): string {
  const date = new Date(nowMs);
  const y = date.getUTCFullYear();
  const m = pad2(date.getUTCMonth() + 1);
  const d = pad2(date.getUTCDate());
  const hex = (entropy ?? randomBytes(4)).subarray(0, 4).toString("hex");
  return `CB-${y}${m}${d}-${hex}`;
}

export function hashClientIp(clientIp: string, salt: Buffer): string {
  return createHmac("sha256", salt).update(clientIp, "utf8").digest("hex").slice(0, 16);
}

export function hashAgentUserId(userId: string, salt: Buffer): string {
  return createHmac("sha256", salt)
    .update(`agent-user:${userId}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}

export class LocalSubmissionStore {
  readonly filePath: string;
  private readonly dataDir: string;
  private readonly ipHashSalt: Buffer;
  private dirEnsured = false;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(dataDir: string, ipHashSalt: Buffer) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, "submissions.jsonl");
    this.ipHashSalt = Buffer.from(ipHashSalt);
  }

  private async ensureDir(): Promise<void> {
    if (this.dirEnsured) {
      return;
    }
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    this.dirEnsured = true;
  }

  private appendLineDurable(line: string): Promise<void> {
    const run = async (): Promise<void> => {
      await this.ensureDir();
      const handle = await open(this.filePath, "a", 0o600);
      try {
        await handle.writeFile(line, { encoding: "utf8" });
        await handle.datasync();
      } finally {
        await handle.close();
      }
    };
    const next = this.writeChain.then(run, run);
    this.writeChain = next.catch(() => {});
    return next;
  }

  async appendSubmission(input: {
    readonly submissionId: string;
    readonly receivedAt: string;
    readonly status: SubmissionRecordStatus;
    readonly bridgeState?: SubmissionBridgeState | undefined;
    readonly clientIp?: string | undefined;
    readonly agentUserId?: string | undefined;
    readonly overlapWarnings?: readonly CookbookOverlapWarning[] | undefined;
    readonly submission: CookbookSubmissionV2;
  }): Promise<StoredSubmissionRecord> {
    const record: StoredSubmissionRecord = {
      recordType: "submission",
      schemaVersion: 2,
      submissionId: input.submissionId,
      receivedAt: input.receivedAt,
      status: input.status,
      ...(input.bridgeState !== undefined ? { bridgeState: input.bridgeState } : {}),
      ...(input.clientIp !== undefined
        ? { clientIpHash: hashClientIp(input.clientIp, this.ipHashSalt) }
        : {}),
      ...(input.agentUserId !== undefined
        ? { user_id_hash: hashAgentUserId(input.agentUserId, this.ipHashSalt) }
        : {}),
      ...(input.overlapWarnings !== undefined && input.overlapWarnings.length > 0
        ? { overlapWarnings: input.overlapWarnings }
        : {}),
      ...input.submission,
    };
    await this.appendLineDurable(`${JSON.stringify(record)}\n`);
    return record;
  }

  async appendBridgeUpdate(input: {
    readonly submissionId: string;
    readonly updatedAt: string;
    readonly status: SubmissionRecordStatus;
    readonly bridgeState: "bridged" | "fallback";
    readonly issueNumber?: number | undefined;
    readonly issueUrl?: string | undefined;
    readonly bridgeError?: string | undefined;
  }): Promise<StoredBridgeUpdateRecord> {
    const record: StoredBridgeUpdateRecord = {
      recordType: "bridge_update",
      submissionId: input.submissionId,
      updatedAt: input.updatedAt,
      status: input.status,
      bridgeState: input.bridgeState,
      ...(input.issueNumber !== undefined ? { issueNumber: input.issueNumber } : {}),
      ...(input.issueUrl !== undefined ? { issueUrl: input.issueUrl } : {}),
      ...(input.bridgeError !== undefined ? { bridgeError: input.bridgeError } : {}),
    };
    await this.appendLineDurable(`${JSON.stringify(record)}\n`);
    return record;
  }
}
