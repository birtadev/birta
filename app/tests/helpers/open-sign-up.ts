// Lets a suite about the ways in run as a version where people open accounts themselves.
// An instance never does (tests/closed-sign-up.test.ts); the core still carries the mechanics.

import { accounts } from "@/extensions/accounts";

accounts.selfSignUp = true;
