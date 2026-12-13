import { TIME_ZONE, dayInZone, type RegistrationPolicySettings } from "@kgc/shared";

/**
 * The pure half of a ticket transfer (T567): may this holder hand their ticket
 * on right now, and is the new name and address usable. No store, no clock of
 * its own, so `ticket-transfer-core.test.ts` pins every branch.
 *
 * An organizer is not asked any of this. Transferring from Attendees is the
 * override: it works with transfers switched off and after the deadline,
 * because "my colleague is coming instead" the morning of day one is exactly
 * when the team needs it to.
 */

export type TransferRefusal =
  | "off"
  | "deadline"
  | "inactive"
  | "checked-in"
  | "same-address"
  | "name"
  | "email";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether the holder may start a transfer at `now`. */
export function transferWindow(
  policy: Pick<RegistrationPolicySettings, "transfersEnabled" | "transferDeadline">,
  now: Date,
  zone: string = TIME_ZONE,
): { open: true } | { open: false; reason: "off" | "deadline" } {
  if (!policy.transfersEnabled) return { open: false, reason: "off" };
  const deadline = policy.transferDeadline?.trim() ?? "";
  // A malformed deadline closes nothing; the dashboard refuses to save one.
  if (deadline && DAY.test(deadline) && dayInZone(now, zone) > deadline) return { open: false, reason: "deadline" };
  return { open: true };
}

/** `2027-04-30` → `April 30, 2027`, for the page and the screen. */
export function deadlineLabel(day: string): string {
  if (!DAY.test(day)) return day;
  const [y, m, d] = day.split("-").map(Number);
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  return `${months[m - 1]} ${d}, ${y}`;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME = 120;

/** The new holder's details as typed, cleaned, or the field that is wrong. */
export function cleanTransferee(
  input: { name?: unknown; email?: unknown },
  fromEmail: string,
): { ok: true; name: string; email: string } | { ok: false; reason: "name" | "email" | "same-address" } {
  const name = String(input.name ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const email = String(input.email ?? "")
    .trim()
    .toLowerCase();
  if (!name || name.length > MAX_NAME) return { ok: false, reason: "name" };
  if (!EMAIL.test(email) || email.length > 254) return { ok: false, reason: "email" };
  if (email === fromEmail.trim().toLowerCase()) return { ok: false, reason: "same-address" };
  return { ok: true, name, email };
}

/** The sentence a holder is shown for each refusal. */
export function refusalMessage(reason: TransferRefusal | "target-active", deadline?: string): string {
  switch (reason) {
    case "off":
      return "Ticket transfers are not open. Email us and we can do it for you.";
    case "deadline":
      return deadline
        ? `Transfers closed on ${deadlineLabel(deadline)}. Email us and we can do it for you.`
        : "Transfers are closed. Email us and we can do it for you.";
    case "inactive":
      return "This ticket is no longer valid, so it cannot be transferred.";
    case "checked-in":
      return "This ticket has already been used to check in, so it cannot be transferred.";
    case "same-address":
      return "That is the address this ticket is already under.";
    case "name":
      return "Enter the new attendee's full name.";
    case "email":
      return "Enter a valid email address for the new attendee.";
    case "target-active":
      return "That address already has a ticket. Email us if you need to combine them.";
  }
}
