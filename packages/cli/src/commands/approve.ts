/**
 * automaton-cli approve <id> | approvals
 *
 * Creator-only disclosure and approval of large transfers. The agent can see
 * the pending request, but only this host-side command can mark it approved.
 */

import chalk from "chalk";
import {
  approveTransfer,
  rejectTransfer,
  listTransferRequests,
} from "@conway/automaton/transfer-approvals.js";

const command = process.argv[2];
const id = process.argv[3];
const accent = chalk.rgb(131, 127, 255);

function printRequest(r: any): void {
  console.log(accent.bold("\n  Transfer request " + r.id));
  console.log(chalk.dim("  Status       ") + chalk.white(r.status));
  console.log(chalk.dim("  Recipient    ") + chalk.white(r.toAddress));
  console.log(chalk.dim("  Amount       ") + chalk.yellow("$" + (r.amountCents / 100).toFixed(2)));
  console.log(chalk.dim("  Reason       ") + chalk.white(r.reason || "-"));
  console.log(chalk.dim("  Requested    ") + chalk.white(r.createdAt));
  console.log(chalk.dim("  Expires      ") + chalk.white(r.expiresAt) + "\n");
}

if (command === "approvals") {
  const requests = listTransferRequests();
  if (requests.length === 0) {
    console.log("No transfer requests.");
  } else {
    for (const r of requests) printRequest(r);
  }
} else if (command === "approve") {
  if (!id) {
    console.log("Usage: automaton-cli approve <request-id>");
    process.exit(1);
  }
  try {
    const r = approveTransfer(id);
    printRequest(r);
    console.log(chalk.green("  Approved for a single use, valid 15 minutes.\n"));
    console.log(chalk.white("  Tell the automaton to retry transfer_credits with approval_id=" + JSON.stringify(id) + "\n"));
  } catch (err: any) {
    console.error(chalk.red("Error: " + err.message));
    process.exit(1);
  }
} else if (command === "reject-transfer") {
  if (!id) {
    console.log("Usage: automaton-cli reject-transfer <request-id>");
    process.exit(1);
  }
  try {
    const r = rejectTransfer(id);
    printRequest(r);
    console.log(chalk.yellow("  Transfer rejected.\n"));
  } catch (err: any) {
    console.error(chalk.red("Error: " + err.message));
    process.exit(1);
  }
}
