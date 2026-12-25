// A stand-in for the app router, for components that call `useRouter()` outside a Next
// app. mock.module is global to the run, so the rest of next/navigation stays real and
// the returned restore puts the original back.

import * as navigation from "next/navigation";
import { mock } from "bun:test";

/** Replace `useRouter` with inert methods; call the result in the file's `afterAll`. */
export function stubRouter(): () => void {
  const real = { ...navigation };
  mock.module("next/navigation", () => ({
    ...real,
    useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, back: () => {} }),
  }));
  return () => {
    mock.module("next/navigation", () => real);
  };
}
