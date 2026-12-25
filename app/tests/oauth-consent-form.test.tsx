import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { borrowDom } from "./helpers/dom";
import * as linguiStandIn from "./helpers/lingui-macro";
import { stubFetch } from "./helpers/fetch";

// The consent step of a chat's connection: the owner sees everything the chat will be
// able to do before any grant exists, and can refuse. The ChatGPT plugin guidelines
// ask for every permission to be named, so the list itself is under test.

mock.module("@lingui/react/macro", () => linguiStandIn);
const releaseDom = borrowDom("https://birta.test/oauth/consent");
const { render, cleanup, fireEvent, act } = await import("@testing-library/react");
const { ConsentForm } = await import("@/app/oauth/consent/consent-form");

const realFetch = globalThis.fetch;
const answers: unknown[] = [];
let assigned: string[] = [];
let restoreAssign: () => void = () => {};

beforeEach(() => {
  answers.length = 0;
  assigned = [];
  globalThis.fetch = stubFetch(async (_input, init) => {
    const body: unknown = JSON.parse(String(init?.body));
    answers.push(body);
    const accepted = typeof body === "object" && body !== null && "accept" in body && body.accept;
    return Response.json({
      redirect: true,
      url: accepted
        ? "https://chat.example/callback?code=c-1&state=st-1"
        : "https://chat.example/callback?error=access_denied",
    });
  });
  const spy = spyOn(window.location, "assign").mockImplementation((url: string | URL) => {
    assigned.push(String(url));
  });
  restoreAssign = () => spy.mockRestore();
});
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  restoreAssign();
});
afterAll(releaseDom);

const QUERY = "client_id=chat-1&sig=s-1";

function consent(): ReturnType<typeof render> {
  return render(
    <ConsentForm
      oauthQuery={QUERY}
      clientName="ChatGPT"
      redirectHost="chatgpt.com"
      chatMark="chatgpt"
      productName="Birta"
      email="anna@studio.test"
    />,
  );
}

test("the consent names everything the chat will be able to do, before anything is granted", () => {
  const view = consent();
  expect(view.getByText("Connect ChatGPT to your projects?")).toBeTruthy();
  const text = view.container.textContent ?? "";
  for (const reach of [
    "Projects, versions, files, settings, visitor stats",
    "the leads your forms collect",
    "publish them to the internet",
    "Delete versions, files and lead forms",
    "Give people access to your projects or take it away",
    "Connect and disconnect your own domains",
    "Answer, close and reopen review remarks",
    "You are signed in as anna@studio.test. The chat will learn this address.",
    // The name is whatever the chat registered; the callback host is what it cannot fake.
    "Access will be sent to chatgpt.com",
  ]) {
    expect(text).toContain(reach);
  }
  expect(view.getByRole("button", { name: "Allow" })).toBeTruthy();
  expect(view.getByRole("button", { name: "Don’t allow" })).toBeTruthy();
  expect(answers).toEqual([]);
});

test("allowing answers the consent endpoint and returns the owner to the chat with a code", async () => {
  const view = consent();
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Allow" }));
  });
  expect(answers).toEqual([{ accept: true, oauth_query: QUERY }]);
  expect(assigned).toEqual(["https://chat.example/callback?code=c-1&state=st-1"]);
});

test("denying grants nothing and returns the owner to the chat with the refusal", async () => {
  const view = consent();
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Don’t allow" }));
  });
  expect(answers).toEqual([{ accept: false, oauth_query: QUERY }]);
  expect(assigned).toEqual(["https://chat.example/callback?error=access_denied"]);
});

test("a nameless chat is still named on the consent", () => {
  const view = render(
    <ConsentForm
      oauthQuery={QUERY}
      clientName=""
      redirectHost={null}
      chatMark={null}
      productName="Birta"
      email="anna@studio.test"
    />,
  );
  expect(view.getByText("Connect this chat app to your projects?")).toBeTruthy();
});
