// What a webhook call carries: the whole event, so the routine it starts
// needs no second trip to learn what happened — the message's text and where to open
// it, or the lead with the fields it was filled with.

import type { Lead } from "@/lib/publish";

export interface ProjectPart {
  slug: string;
  name: string;
  url: string;
}

export interface MessageEvent {
  project: ProjectPart;
  thread: { number: number; label: string; page: string; url: string | null };
  // The version an edit for this thread lands on: the draft, else the published one.
  version: number | null;
  message: { id: string; text: string; author: string };
  // The author's own connected agents this message calls, by short name.
  mentions: string[];
}

export interface LeadEvent {
  project: ProjectPart;
  lead: Lead;
  url: string;
}

/** The body for a message the webhook's owner wrote in a thread. */
export function messageBody(event: MessageEvent, sentAt: Date): string {
  return JSON.stringify({ event: "thread.message", sentAt: sentAt.toISOString(), ...event });
}

/** The body for a lead a form received. */
export function leadBody(event: LeadEvent, sentAt: Date): string {
  const { lead } = event;
  return JSON.stringify({
    event: "lead.created",
    sentAt: sentAt.toISOString(),
    project: event.project,
    lead: {
      id: lead.id,
      form: lead.form,
      ...(lead.formLabel === undefined ? {} : { formLabel: lead.formLabel }),
      receivedAt: lead.at,
      host: lead.host,
      fields: lead.fields,
      url: event.url,
    },
  });
}

/** The body "Send test" sends: says it is a test, so a routine can tell it from an event. */
export function testBody(sentAt: Date, productName: string): string {
  return JSON.stringify({
    event: "test",
    sentAt: sentAt.toISOString(),
    message: `Test call from ${productName}. Nothing happened in your projects.`,
  });
}
