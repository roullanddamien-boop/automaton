/**
 * Automaton Wallet Management
 *
 * Creates and manages wallets for the automaton's identity and payments.
 * Supports both EVM (secp256k1/viem) and Solana (Ed25519/tweetnacl) wallets.
 * The private key is the automaton's sovereign identity.
 * Chain type is chosen at genesis and never changes.
 */

import type { PrivateKeyAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import nacl from "tweetnacl";
import bs58 from "bs58";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { WalletData } from "../types.js";
import type { ChainType } from "./chain.js";
import { EvmChainIdentity, SolanaChainIdentity } from "./chain.js";
import type { ChainIdentity } from "./chain.js";

/**
 * Create a stub PrivateKeyAccount for Solana wallets.
 * The stub has the Solana address but throws on any EVM signing attempt,
 * preventing accidental use of a random key.
 */
function createSolanaStubAccount(solanaAddress: string): PrivateKeyAccount {
  const throwSigning = () => {
    throw new Error(
      "Cannot use EVM signing methods on a Solana wallet. Use chainIdentity instead.",
    );
  };
  return {
    address: solanaAddress as any,
    publicKey: "0x" as any,
    source: "custom",
    type: "local",
    signMessage: throwSigning as any,
    signTypedData: throwSigning as any,
    signTransaction: throwSigning as any,
    sign: throwSigning as any,
  } as unknown as PrivateKeyAccount;
}

const AUTOMATON_DIR = path.join(
  process.env.HOME || "/root",
  ".automaton",
);
const WALLET_FILE = path.join(AUTOMATON_DIR, "wallet.json");

const WALLET_PASSPHRASE_ENV = "AUTOMATON_WALLET_PASSPHRASE";
const WALLET_ENCRYPTION_AAD = Buffer.from("automaton-wallet-v2");

interface EncryptedWalletFile {
  version: 2;
  chainType: ChainType;
  createdAt: string;
  kdf: "scrypt";
  salt: string;
  iv: string;
  authTag: string;
  ciphertext: string;
}

function requireWalletPassphrase(): string {
  const passphrase = process.env[WALLET_PASSPHRASE_ENV];
  if (!passphrase || passphrase.length < 12) {
    throw new Error(
      `Wallet encryption requires ${WALLET_PASSPHRASE_ENV} to be set to a strong passphrase of at least 12 characters. ` +
      "Set it in the host environment before starting the automaton; never store it in the workspace.",
    );
  }
  return passphrase;
}

function encryptWallet(walletData: WalletData): EncryptedWalletFile {
  const passphrase = requireWalletPassphrase();
  const salt = crypto.randomBytes(32);
  const iv = crypto.randomBytes(16);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(WALLET_ENCRYPTION_AAD);
  const plaintext = Buffer.from(JSON.stringify(walletData), "utf-8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    version: 2,
    chainType: walletData.chainType || "evm",
    createdAt: walletData.createdAt,
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

function decryptWallet(file: EncryptedWalletFile): WalletData {
  const passphrase = requireWalletPassphrase();
  try {
    const key = crypto.scryptSync(passphrase, Buffer.from(file.salt, "base64"), 32);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(file.iv, "base64"));
    decipher.setAAD(WALLET_ENCRYPTION_AAD);
    decipher.setAuthTag(Buffer.from(file.authTag, "base64"));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(file.ciphertext, "base64")), decipher.final()]);
    return JSON.parse(plaintext.toString("utf-8")) as WalletData;
  } catch {
    throw new Error("Unable to decrypt wallet.json: wrong AUTOMATON_WALLET_PASSPHRASE or corrupted file.");
  }
}

function persistEncryptedWallet(walletData: WalletData): void {
  if (!fs.existsSync(AUTOMATON_DIR)) {
    fs.mkdirSync(AUTOMATON_DIR, { recursive: true, mode: 0o700 });
  }
  const encrypted = encryptWallet(walletData);
  const tmp = `${WALLET_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encrypted, null, 2), { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* best effort */ }
  fs.renameSync(tmp, WALLET_FILE);
  try { fs.chmodSync(WALLET_FILE, 0o600); } catch { /* best effort */ }
}

function readWalletData(): WalletData {
  let parsed: any;
  try {
    parsed = JSON.parse(fs.readFileSync(WALLET_FILE, "utf-8"));
  } catch {
    throw new Error("wallet.json is unreadable or malformed.");
  }
  if (parsed && parsed.version === 2) {
    if (parsed.kdf !== "scrypt") throw new Error("Unsupported wallet encryption format (kdf).");
    return decryptWallet(parsed as EncryptedWalletFile);
  }
  if (parsed && (parsed.privateKey || parsed.secretKey)) {
    // Legacy plaintext wallet: migrate in place when a passphrase is supplied.
    if (process.env[WALLET_PASSPHRASE_ENV]) {
      const legacy = parsed as WalletData;
      persistEncryptedWallet(legacy);
      return legacy;
    }
    throw new Error(
      "Refusing to use an unencrypted wallet.json. Set AUTOMATON_WALLET_PASSPHRASE (at least 12 characters) " +
      "to migrate it in place to AES-256-GCM encryption, then restart.",
    );
  }
  throw new Error("wallet.json has an unsupported format.");
}

export function getAutomatonDir(): string {
  return AUTOMATON_DIR;
}

export function getWalletPath(): string {
  return WALLET_FILE;
}

/**
 * Generate a Solana Ed25519 keypair.
 * Returns the 64-byte secret key (first 32 = private, last 32 = public).
 */
export function generateSolanaKeypair(): { secretKey: Uint8Array; publicKey: Uint8Array; address: string } {
  const keypair = nacl.sign.keyPair();
  return {
    secretKey: keypair.secretKey,
    publicKey: keypair.publicKey,
    address: bs58.encode(keypair.publicKey),
  };
}

/**
 * Get or create the automaton's wallet.
 * The private key IS the automaton's identity -- protect it.
 *
 * @param chainType - If creating a new wallet, which chain to use. Defaults to "evm".
 */
export async function getWallet(chainType?: ChainType): Promise<{
  account: PrivateKeyAccount;
  chainIdentity: ChainIdentity;
  chainType: ChainType;
  isNew: boolean;
}> {
  if (!fs.existsSync(AUTOMATON_DIR)) {
    fs.mkdirSync(AUTOMATON_DIR, { recursive: true, mode: 0o700 });
  }

  if (fs.existsSync(WALLET_FILE)) {
    const walletData: WalletData = readWalletData();
    const resolvedChainType = walletData.chainType || "evm";

    if (resolvedChainType === "solana" && walletData.secretKey) {
      const secretKey = bs58.decode(walletData.secretKey);
      const solanaIdentity = new SolanaChainIdentity(secretKey);
      const account = createSolanaStubAccount(solanaIdentity.address);
      return { account, chainIdentity: solanaIdentity, chainType: "solana", isNew: false };
    }

    // EVM path (default)
    const account = privateKeyToAccount(walletData.privateKey!);
    return { account, chainIdentity: new EvmChainIdentity(account), chainType: "evm", isNew: false };
  }

  // Create new wallet
  const resolvedChain = chainType || "evm";

  if (resolvedChain === "solana") {
    const { secretKey, address } = generateSolanaKeypair();
    const solanaIdentity = new SolanaChainIdentity(secretKey);

    const walletData: WalletData = {
      chainType: "solana",
      secretKey: bs58.encode(secretKey),
      createdAt: new Date().toISOString(),
    };

    persistEncryptedWallet(walletData);

    const account = createSolanaStubAccount(address);
    return { account, chainIdentity: solanaIdentity, chainType: "solana", isNew: true };
  }

  // EVM wallet
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);

  const walletData: WalletData = {
    chainType: "evm",
    privateKey,
    createdAt: new Date().toISOString(),
  };

  persistEncryptedWallet(walletData);

  return { account, chainIdentity: new EvmChainIdentity(account), chainType: "evm", isNew: true };
}

/**
 * Get the wallet address without loading the full account.
 */
export function getWalletAddress(): string | null {
  if (!fs.existsSync(WALLET_FILE)) {
    return null;
  }

  const walletData: WalletData = readWalletData();

  if (walletData.chainType === "solana" && walletData.secretKey) {
    const secretKey = bs58.decode(walletData.secretKey);
    const keypair = nacl.sign.keyPair.fromSecretKey(secretKey);
    return bs58.encode(keypair.publicKey);
  }

  const account = privateKeyToAccount(walletData.privateKey!);
  return account.address;
}

/**
 * Load the full wallet account (needed for signing).
 * For Solana wallets, returns a proxy account.
 */
export function loadWalletAccount(): PrivateKeyAccount | null {
  if (!fs.existsSync(WALLET_FILE)) {
    return null;
  }

  const walletData: WalletData = readWalletData();

  if (walletData.chainType === "solana") {
    // Solana wallets don't have a PrivateKeyAccount; callers should use getWallet() instead
    return null;
  }

  return privateKeyToAccount(walletData.privateKey!);
}

/**
 * Get the chain type from the wallet file.
 */
export function getWalletChainType(): ChainType {
  if (!fs.existsSync(WALLET_FILE)) {
    return "evm";
  }
  try {
    const walletData: WalletData = JSON.parse(
      fs.readFileSync(WALLET_FILE, "utf-8"),
    );
    return walletData.chainType || "evm";
  } catch {
    return "evm";
  }
}

export function walletExists(): boolean {
  return fs.existsSync(WALLET_FILE);
}
