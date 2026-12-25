// The button of the stack's own provider on the sign-in screen, beside Google and GitHub.
//
// tests/login-form-github.test.tsx covers the provider row itself; this file covers
// what the third provider adds to it.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import * as navigation from "next/navigation";

import * as authClientModule from "@/lib/auth-client";

import { borrowDom } from "./helpers/dom";
import * as linguiStandIn from "./helpers/lingui-macro";

mock.module("@lingui/react/macro", () => linguiStandIn);

const realNavigation = { ...navigation };
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));

interface Handlers {
  onError?: (ctx: { response: Response; error: Record<string, unknown> }) => void;
}

let socialCalls: Record<string, unknown>[] = [];
// What the mocked client does with the handlers; nothing by default — still in flight.
let onSocial: (handlers: Handlers) => void = () => undefined;

const realAuthClient = { ...authClientModule };
mock.module("@/lib/auth-client", () => ({
  ...realAuthClient,
  authClient: {
    emailOtp: { sendVerificationOtp: async (): Promise<void> => undefined },
    signIn: {
      emailOtp: async (): Promise<void> => undefined,
      email: async (): Promise<void> => undefined,
      social: async (body: Record<string, unknown>, handlers: Handlers): Promise<void> => {
        socialCalls.push(body);
        onSocial(handlers);
      },
    },
  },
}));

const releaseDom = borrowDom("https://app.example.test/login");

const { act, cleanup, fireEvent, render } = await import("@testing-library/react");
const { LoginForm } = await import("@/app/login/login-form");

const GITHUB = "Continue with GitHub";
const NAME = "Example ID";
const OWN = `Continue with ${NAME}`;

beforeEach(() => {
  socialCalls = [];
  onSocial = () => undefined;
});

afterEach(async () => {
  cleanup();
  window.history.replaceState(null, "", "/login");
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

afterAll(() => {
  mock.module("@/lib/auth-client", () => realAuthClient);
  mock.module("next/navigation", () => realNavigation);
  releaseDom();
});

/** The button whose label is this text. */
function button(view: ReturnType<typeof render>, label: string): HTMLButtonElement | null {
  return view.queryByText(label)?.closest("button") ?? null;
}

test("the provider stands under the others with its own mark, and alone it still brings the divider", () => {
  const row = render(<LoginForm githubEnabled ownProviderName={NAME} />);
  const github = button(row, GITHUB);
  const own = button(row, OWN);
  expect(github?.compareDocumentPosition(own ?? document.body)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(own?.querySelector("svg")).not.toBeNull();
  cleanup();

  const alone = render(<LoginForm ownProviderName={NAME} />);
  expect(button(alone, OWN)?.className).toContain("w-full");
  expect(alone.getByText("or")).toBeTruthy();
});

test("a screen that does not offer the provider has no such button", () => {
  const view = render(<LoginForm githubEnabled />);
  expect(button(view, OWN)).toBeNull();
});

test("pressing it leaves for the provider under its id, with its own failure marker", async () => {
  const view = render(<LoginForm ownProviderName={NAME} />);
  await act(async () => {
    fireEvent.click(button(view, OWN) ?? document.body);
  });

  expect(socialCalls[0]?.provider).toBe("oauth");
  expect(socialCalls[0]?.callbackURL).toBe("/");
  expect(String(socialCalls[0]?.errorCallbackURL)).toBe("/login?authError=oauth");
});

test("a failed return and the badge speak of this provider", () => {
  const failed = render(
    <LoginForm ownProviderName={NAME} signInFailure={{ provider: "oauth", unverifiedEmail: false }} />,
  );
  expect(
    failed.getByText("Could not sign in with Example ID. Try again, or sign in with a code."),
  ).toBeTruthy();
  cleanup();

  const returning = render(<LoginForm githubEnabled ownProviderName={NAME} lastUsed="oauth" />);
  expect(button(returning, OWN)?.textContent).toContain("Last used");
  expect(button(returning, GITHUB)?.textContent).not.toContain("Last used");
});
