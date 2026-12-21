/**
 * Human confirmation queue for large credit transfers.
 *
 * Transfers above treasuryPolicy.requireConfirmationAboveCents are held in
 * ~/.automaton/transfer-approvals.json until the creator approves them from
 * the host CLI (`automaton-cli approve <id>`). An approval is single-use,
 * expires after 15 minutes, and is bound to the exact recipient and amount.
 *
 * This is a human-in-the-loop control, not a cryptographic boundary against
 * a fully shell-capable agent running as the same OS user. Run the agent in
 * an isolated VM/user and keep the host account separate.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getAutomatonDir } from "../identity/wallet.js";

export const PENDING_TRANSFER_TTL_MS = 24 * 60 * 60 * 1000;
export const APPROVED_TRANSFER_TTL_MS = 15 * 60 * 1000;

export interface PendingTransfer {
  id: string;
  toAddress: string;
  amountCents: number;
  reason?: string;
  createdAt: string;
  expiresAt: string;
  status: "pending" | "approved" | "rejected" | "consumed";
  approvedAt?: string;
  consumedAt?: string;
  signature?: string;
}

interface ApprovalStore {
  version: 1;
  requests: PendingTransfer[];
}

function approvalsPath(): string {
  return path.join(getAutomatonDir(), "transfer-approvals.json");
}

function approvalKeyPath(): string {
  return path.join(getAutomatonDir(), "approval.key");
}

function ensureDir(): void {
  const dir = getAutomatonDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function writePrivateJson(filePath: string, value: unknown): void {
  ensureDir();
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  try { fs.chmodSync(filePath, 0o600); } catch { /* best effort */ }
}

function loadStore(): ApprovalStore {
  const file = approvalsPath();
  if (!fs.existsSync(file)) {
    return { version: 1, requests: [] };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (!raw || !Array.isArray(raw.requests)) return { version: 1, requests: [] };
    return { version: 1, requests: raw.requests as PendingTransfer[] };
  } catch {
    return { version: 1, requests: [] };
  }
}

function saveStore(store: ApprovalStore): void {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  store.requests = store.requests.filter((r) => {
    if (r.status === "pending" || r.status === "approved") return true;
    return new Date(r.createdAt).getTime() > cutoff;
  });
  writePrivateJson(approvalsPath(), store);
}

function getApprovalKey(): Buffer {
  ensureDir();
  const file = approvalKeyPath();
  if (fs.existsSync(file)) {
    const key = Buffer.from(fs.readFileSync(file, "utf-8").trim(), "base64");
    if (key.length === 32) return key;
    throw new Error("approval.key is corrupt; refusing to continue");
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(file, key.toString("base64"), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
  return key;
}

function approvalPayload(request: PendingTransfer): string {
  return [request.id, request.toAddress, String(request.amountCents), request.expiresAt].join("\n");
}

function signRequest(request: PendingTransfer, key: Buffer): string {
  return crypto.createHmac("sha256", key).update(approvalPayload(request)).digest("hex");
}

function verifySignature(request: PendingTransfer): boolean {
  if (!request.signature) return false;
  const expected = signRequest(request, getApprovalKey());
  const a = Buffer.from(expected, "utf-8");
  const b = Buffer.from(request.signature, "utf-8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Create (or reuse) a pending request. The agent never receives the key.
 */
export function createPendingTransfer(input: {
  toAddress: string;
  amountCents: number;
  reason?: string;
}): PendingTransfer {
  const store = loadStore();
  const now = Date.now();
  const recent = store.requests.find(
    (r) =>
      r.status === "pending" &&
      r.toAddress === input.toAddress &&
      r.amountCents === input.amountCents &&
      new Date(r.expiresAt).getTime() > now &&
      now - new Date(r.createdAt).getTime() < 10 * 60 * 1000,
  );
  if (recent) return recent;

  const request: PendingTransfer = {
    id: crypto.randomUUID(),
    toAddress: input.toAddress,
    amountCents: input.amountCents,
    reason: input.reason,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + PENDING_TRANSFER_TTL_MS).toISOString(),
    status: "pending",
  };
  // Make sure the HMAC key exists before the creator is asked to approve.
  getApprovalKey();
  store.requests.push(request);
  saveStore(store);
  return request;
}

/** Called only by the host-side CLI. */
export function approveTransfer(id: string): PendingTransfer {
  const store = loadStore();
  const request = store.requests.find((r) => r.id === id);
  if (!request) throw new Error(`No transfer request with id ${id}`);
  if (request.status !== "pending") {
    throw new Error(`Transfer ${id} is ${request.status}, not pending`);
  }
  if (new Date(request.expiresAt).getTime() <= Date.now()) {
    request.status = "rejected";
    saveStore(store);
    throw new Error(`Transfer ${id} has expired`);
  }
  const now = Date.now();
  request.status = "approved";
  request.approvedAt = new Date(now).toISOString();
  request.expiresAt = new Date(now + APPROVED_TRANSFER_TTL_MS).toISOString();
  request.signature = signRequest(request, getApprovalKey());
  saveStore(store);
  return request;
}

/** Called only by the host-side CLI. */
export function rejectTransfer(id: string): PendingTransfer {
  const store = loadStore();
  const request = store.requests.find((r) => r.id === id);
  if (!request) throw new Error(`No transfer request with id ${id}`);
  if (request.status !== "pending") {
    throw new Error(`Transfer ${id} is ${request.status}, not pending`);
  }
  request.status = "rejected";
  saveStore(store);
  return request;
}

export function listTransferRequests(): PendingTransfer[] {
  return loadStore().requests.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Validate and consume a one-time approval before executing a transfer.
 * The caller must pass exactly the recipient and amount shown to the creator.
 */
export function consumeTransferApproval(input: {
  id: string;
  toAddress: string;
  amountCents: number;
}): { ok: true; request: PendingTransfer } | { ok: false; error: string } {
  const store = loadStore();
  const request = store.requests.find((r) => r.id === input.id);
  if (!request) return { ok: false, error: "Unknown approval_id. Ask the creator to approve the transfer first." };
  if (request.status === "consumed") return { ok: false, error: "This approval was already used." };
  if (request.status !== "approved") return { ok: false, error: `Transfer ${input.id} is ${request.status}; human approval is required.` };
  if (new Date(request.expiresAt).getTime() <= Date.now()) {
    request.status = "rejected";
    saveStore(store);
    return { ok: false, error: "This approval has expired. Request a new confirmation." };
  }
  if (request.toAddress !== input.toAddress || request.amountCents !== input.amountCents) {
    return { ok: false, error: "Approval does not match this recipient or amount." };
  }
  if (!verifySignature(request)) {
    return { ok: false, error: "Approval signature is invalid." };
  }
  request.status = "consumed";
  request.consumedAt = new Date().toISOString();
  saveStore(store);
  return { ok: true, request };
}
