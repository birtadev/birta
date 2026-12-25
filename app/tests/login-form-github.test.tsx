// The provider row on the sign-in screen with GitHub beside Google.
//
// tests/login-form.test.tsx covers the rest of the screen; this file covers
// the second provider, its failures and the last-used badge.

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
const GOOGLE = "Continue with Google";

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

test("both providers stand in one row, Google first, with the divider under them", () => {
  const view = render(<LoginForm googleEnabled githubEnabled />);
  const google = button(view, GOOGLE);
  const github = button(view, GITHUB);

  expect(google).not.toBeNull();
  expect(github).not.toBeNull();
  // One column, Google on top.
  expect(google?.parentElement).toBe(github?.parentElement ?? null);
  expect(google?.compareDocumentPosition(github ?? document.body)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  // Each wears its mark.
  expect(google?.querySelector("svg")).not.toBeNull();
  expect(github?.querySelector("svg")).not.toBeNull();
  expect(view.getByText("or")).toBeTruthy();
});

test("a lone provider is a full-width band like a pair, with the divider under it", () => {
  const githubOnly = render(<LoginForm githubEnabled />);
  expect(button(githubOnly, GOOGLE)).toBeNull();
  expect(button(githubOnly, GITHUB)?.className).toContain("w-full");
  expect(githubOnly.getByText("or")).toBeTruthy();
  cleanup();

  const googleOnly = render(<LoginForm googleEnabled />);
  expect(button(googleOnly, GITHUB)).toBeNull();
  expect(button(googleOnly, GOOGLE)?.className).toContain("w-full");
});

test("neither provider: no row and no divider, the password link still there", () => {
  const view = render(<LoginForm />);
  expect(button(view, GITHUB)).toBeNull();
  expect(view.queryByText("or")).toBeNull();
  expect(view.getByText("Sign in with a password")).toBeTruthy();
});

test("pressing GitHub leaves for GitHub with the destinations a code would reach", async () => {
  const view = render(<LoginForm githubEnabled />);
  await act(async () => {
    fireEvent.click(button(view, GITHUB) ?? document.body);
  });

  expect(socialCalls[0]?.provider).toBe("github");
  expect(socialCalls[0]?.callbackURL).toBe("/");
  expect(String(socialCalls[0]?.errorCallbackURL)).toBe("/login?authError=github");
  cleanup();

  const chat = render(
    <LoginForm githubEnabled oauthQuery="client_id=chat&redirect_uri=https%3A%2F%2Fchat.example" />,
  );
  await act(async () => {
    fireEvent.click(button(chat, GITHUB) ?? document.body);
  });
  expect(socialCalls[1]?.callbackURL).toBe(
    "/api/auth/oauth2/authorize?client_id=chat&redirect_uri=https%3A%2F%2Fchat.example",
  );
});

test("GitHub never reached says so on the page, in GitHub's words", async () => {
  onSocial = (handlers) =>
    handlers.onError?.({ response: new Response(null, { status: 500 }), error: {} });
  const view = render(<LoginForm googleEnabled githubEnabled />);
  await act(async () => {
    fireEvent.click(button(view, GITHUB) ?? document.body);
  });
  expect(
    view.getByText("Could not sign in with GitHub. Try again, or sign in with a code."),
  ).toBeTruthy();
  expect(button(view, GITHUB)?.disabled).toBeFalse();
});

test("a failed GitHub return lands on the address step with its message", () => {
  const failed = render(
    <LoginForm githubEnabled signInFailure={{ provider: "github", unverifiedEmail: false }} />,
  );
  expect(
    failed.getByText("Could not sign in with GitHub. Try again, or sign in with a code."),
  ).toBeTruthy();
  expect(failed.getByText("Continue")).toBeTruthy();
  cleanup();

  const unverified = render(
    <LoginForm githubEnabled signInFailure={{ provider: "github", unverifiedEmail: true }} />,
  );
  expect(
    unverified.getByText(
      "Your GitHub account has no verified primary email. Verify it on GitHub, or sign in with a code.",
    ),
  ).toBeTruthy();
});

test("the badge sits on the provider this browser last came in through, and only there", () => {
  const github = render(<LoginForm googleEnabled githubEnabled lastUsed="github" />);
  expect(button(github, GITHUB)?.textContent).toContain("Last used");
  expect(button(github, GOOGLE)?.textContent).not.toContain("Last used");
  expect(github.getAllByText("Last used")).toHaveLength(1);
  cleanup();

  const google = render(<LoginForm googleEnabled githubEnabled lastUsed="google" />);
  expect(button(google, GOOGLE)?.textContent).toContain("Last used");
  expect(button(google, GITHUB)?.textContent).not.toContain("Last used");
  cleanup();

  const none = render(<LoginForm googleEnabled githubEnabled />);
  expect(none.queryByText("Last used")).toBeNull();
});

test("the password step offers neither provider", () => {
  const view = render(<LoginForm initialStep="password" googleEnabled githubEnabled lastUsed="github" />);
  expect(view.getByText("Password sign-in")).toBeTruthy();
  expect(button(view, GITHUB)).toBeNull();
  expect(button(view, GOOGLE)).toBeNull();
});
