// The menu's access window and request window: the panel's access
// block, drawn on the page. Everything it shows comes from `_review/access`, and every
// change answers with the whole window afresh, which is redrawn from that — the panel
// and the window read one core, so they show the same thing.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure; menu.js opens the windows and places them.
/* eslint-disable @typescript-eslint/no-unused-vars */

// Put on the address the sign-in brings a guest back to, so the window opens again.
const ACCESS_RETURN = "_bm";
const ROLES = ["edit", "comment", "view"];
// The roles as each place names them.
const ROLE_WORD = { edit: "roleEdit", comment: "roleComment", view: "roleView", owner: "roleOwner" };

/** Fill a menu window of this kind from the server's answer. */
async function paintAccessWindow(kind) {
  const win = menuWin;
  const answer = await send("GET", "/access", null);
  // Closed or replaced while the answer was on its way.
  if (menuWin !== win) return;
  if (answer.error) {
    win.el.textContent = "";
    win.el.appendChild(make("div", "err", S.errors[answer.error] || S.errors.generic));
    placeOverMenu(win.el);
    return;
  }
  drawWindow(kind, answer.data);
}

/** Redraw the open window from a fresh state, and the access button's label with it. */
function drawWindow(kind, data) {
  if (!menuWin) return;
  closeChoice();
  menu.access = data.access === "link" ? (data.passwordOn ? "password" : "link") : "private";
  const el = menuWin.el;
  el.textContent = "";
  if (kind === "request") drawRequest(el, data);
  else if (data.role === "owner") drawOwner(el, data);
  else drawReader(el, data);
  placeOverMenu(el);
  paintMenu();
}

/** One change from the window; the answer is the window afresh, or a refusal said in it. */
async function accessWrite(action, body, kind) {
  const answer = await send("POST", "/access/" + action, body);
  if (!menuWin) return;
  if (answer.error) {
    sayInWindow(S.errors[answer.error] || S.errors.generic);
    return;
  }
  drawWindow(kind || "access", answer.data);
}

/** A refusal at the bottom of the window, replacing the previous one. */
function sayInWindow(text) {
  if (!menuWin) return;
  const old = menuWin.el.querySelector(".err");
  if (old) old.remove();
  menuWin.el.appendChild(make("div", "err", text));
}

/** The member roles as choice options, each with what it allows. */
function roleOptions(roles) {
  return roles.map((role) => ({ value: role, label: S.ui[ROLE_WORD[role]], hint: S.ui[ROLE_WORD[role] + "Hint"] }));
}

/** The window's head: its title and the access label the menu's button wears. */
function windowHead(el, title, data) {
  const head = make("div", "wh");
  head.appendChild(make("b", null, title));
  if (data) {
    const kind = data.access !== "link" ? "private" : data.passwordOn ? "password" : "link";
    const chip = make("span", "chip" + (kind === "private" ? "" : " lit"));
    chip.appendChild(glyph(kind === "private" ? "lock" : kind === "password" ? "key" : "link"));
    chip.appendChild(D.createTextNode(
      kind === "private" ? S.ui.accessPrivate : kind === "password" ? S.ui.accessPassword : S.ui.accessLink,
    ));
    head.appendChild(chip);
  }
  el.appendChild(head);
}

/** The window's foot: the project's address and "Copy link". */
function windowFoot(el, link) {
  const foot = make("div", "wf");
  let host = link;
  try {
    host = new URL(link).host;
  } catch {
    // Shown as it came.
  }
  foot.appendChild(make("span", "addr", host));
  const copy = copyButton(S.ui.copyLink, S.ui.copied, link);
  copy.prepend(glyph("link"));
  foot.appendChild(copy);
  el.appendChild(foot);
}

/** Up to two letters for an avatar: from the name when set, else from the email. */
function initials(name, email) {
  const words = (name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (email || "?").slice(0, 2).toUpperCase();
}

/** The people with access: the owner, members and invitations. */
function peopleList(data, editable) {
  const list = make("div", "people");
  list.appendChild(personRow(data.owner, false, false, S.ui.roleOwner));
  for (const member of data.members) list.appendChild(personRow(member, false, editable));
  for (const invite of data.invites) list.appendChild(personRow(invite, true, editable));
  return list;
}

/**
 * One person: an avatar, the name over the email, an invite mark, and their role — a
 * menu with "Remove access" for the owner, a word for everyone else.
 */
function personRow(person, invited, editable, fixedRole) {
  const row = make("div", "person");
  const avatar = make("span", "av" + (invited ? " ghost" : ""));
  if (invited) avatar.appendChild(glyph("mail"));
  else avatar.textContent = initials(person.name, person.email);
  row.appendChild(avatar);
  const who = make("span", "who");
  const titled = person.name && person.name !== person.email;
  who.appendChild(make("b", null, titled ? person.name : person.email));
  if (invited) who.appendChild(make("small", "sent", S.ui.inviteSent));
  else if (person.you) who.appendChild(make("small", null, S.ui.you));
  else if (titled) who.appendChild(make("small", null, person.email));
  row.appendChild(who);
  if (fixedRole || !editable) {
    row.appendChild(make("span", "pr", fixedRole || S.ui[ROLE_WORD[person.role]]));
    return row;
  }
  row.appendChild(
    choiceButton(
      S.ui.role + ": " + person.email,
      roleOptions(ROLES),
      person.role,
      (role) => void accessWrite("role", { email: person.email, role: role }),
      { icon: "remove", label: S.ui.removePerson, onPick: () => askRevoke(row, person.email) },
      "end",
    ),
  );
  return row;
}

/** Taking access away asks first, under the person's row. */
function askRevoke(row, email) {
  if (row.nextElementSibling && row.nextElementSibling.classList.contains("ask")) return;
  const ask = askRow("ask", S.ui.confirmRemove, S.ui.cancel, S.ui.removePerson, () => ask.remove(), () =>
    void accessWrite("remove", { email: email }),
  );
  row.after(ask);
}

/** An undecided request as an amber plaque: who asks, the role picked in advance, the decisions. */
function requestPlaque(request) {
  const plaque = make("div", "rq");
  const line = make("p");
  line.appendChild(make("b", null, request.email));
  line.appendChild(D.createTextNode(" " + S.ui.asksForAccess));
  plaque.appendChild(line);
  let role = request.requestedRole;
  const row = make("div", "arow");
  row.appendChild(choiceButton(S.ui.roleToGrant, roleOptions(ROLES), role, (next) => {
    role = next;
    row.querySelector(".ch .cv").textContent = S.ui[ROLE_WORD[next]];
  }));
  const grow = make("span", "grow");
  row.appendChild(grow);
  row.appendChild(windowButton(S.ui.decline, () => void accessWrite("decide", { id: request.id, decision: "decline" }), "quiet"));
  row.appendChild(windowButton(S.ui.grant, () => void accessWrite("decide", { id: request.id, role: role }), "go"));
  plaque.appendChild(row);
  return plaque;
}

/**
 * "Who opens the site" as one line, the way shared documents show it: the value as a
 * list and, by link, the role it gives on the right; a sentence under it says what the
 * value means. Read-only for everyone but the owner.
 */
function accessLine(data, editable) {
  const block = make("div", "ga");
  const line = make("div", "gline");
  const accessOptions = [
    { value: "invited", label: S.ui.invitedOnly, icon: "lock" },
    { value: "link", label: S.ui.anyoneWithLink, icon: "link" },
  ];
  const roleChoices = [
    { value: "view", label: S.ui.roleView, icon: "eye" },
    { value: "comment", label: S.ui.roleComment, icon: "comment" },
  ];
  if (editable) {
    line.appendChild(choiceButton(S.ui.whoOpens, accessOptions, data.access, (access) => void accessWrite("general", { access: access }), null, "lead"));
  } else {
    const value = make("span", "gv");
    value.appendChild(glyph(data.access === "link" ? "link" : "lock"));
    value.appendChild(D.createTextNode(data.access === "link" ? S.ui.anyoneWithLink : S.ui.invitedOnly));
    line.appendChild(value);
  }
  if (data.access === "link") {
    if (editable) {
      line.appendChild(choiceButton(S.ui.linkRole, roleChoices, data.linkRole, (role) => void accessWrite("general", { linkRole: role }), null, "end"));
    } else {
      line.appendChild(make("span", "pr end", S.ui[ROLE_WORD[data.linkRole]]));
    }
  }
  block.appendChild(line);
  const note = make("p", "note");
  note.appendChild(glyph("info"));
  note.appendChild(D.createTextNode(
    data.access !== "link" ? S.ui.noteInvited : data.passwordOn ? S.ui.notePassword : S.ui.noteLink,
  ));
  block.appendChild(note);
  return block;
}

/** The owner's window: requests, invite, the list, who opens the site, password, indexing. */
function drawOwner(el, data) {
  windowHead(el, S.ui.accessTitle, data);
  const body = make("div", "wb");
  for (const request of data.requests) body.appendChild(requestPlaque(request));

  const field = make("input", "email");
  field.type = "email";
  field.placeholder = S.ui.emailPlaceholder;
  field.setAttribute("aria-label", S.ui.emailPlaceholder);
  let inviteRole = "edit";
  const well = make("span", "field");
  well.appendChild(field);
  const roleButton = choiceButton(S.ui.inviteRole, roleOptions(ROLES), inviteRole, (role) => {
    inviteRole = role;
    roleButton.querySelector(".cv").textContent = S.ui[ROLE_WORD[role]];
  }, null, "end in");
  well.appendChild(roleButton);
  const send = () => {
    if (field.value.trim() === "") return;
    void accessWrite("invite", { email: field.value.trim(), role: inviteRole });
  };
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter") send();
  });
  const line = make("div", "arow invite");
  line.appendChild(well);
  line.appendChild(windowButton(S.ui.invite, send, "go"));
  body.appendChild(line);
  body.appendChild(peopleList(data, true));

  body.appendChild(make("div", "sep"));
  body.appendChild(make("div", "ah", S.ui.whoOpens));
  body.appendChild(accessLine(data, true));
  if (data.access === "link") body.appendChild(passwordPart(data));
  body.appendChild(indexingRow(data));
  el.appendChild(body);
  windowFoot(el, data.link);
}

/**
 * The password, nested under "anyone with the link": a switch; on, its value to
 * copy or change. Switching on asks for a value first — an "on" with nothing to type
 * would close the site to everyone.
 */
function passwordPart(data) {
  const part = make("div", "nest");
  const editor = make("div", "arow pwedit");
  const value = make("input", "pw");
  value.type = "text";
  value.autocomplete = "off";
  value.placeholder = S.ui.passwordPlaceholder;
  value.setAttribute("aria-label", S.ui.passwordPlaceholder);
  value.value = data.password || "";
  editor.appendChild(value);
  const save = () => {
    if (value.value === "") return;
    void accessWrite("password", { on: true, password: value.value });
  };
  value.addEventListener("keydown", (event) => {
    if (event.key === "Enter") save();
  });
  editor.appendChild(windowButton(S.ui.save, save, "go"));
  const openEditor = () => {
    shown.remove();
    part.appendChild(editor);
    value.focus();
  };
  part.appendChild(switchRow(S.ui.passwordToggle, null, data.passwordOn, false, (on) => {
    if (!on) return void accessWrite("password", { on: false });
    openEditor();
  }));
  const shown = make("div", "pwbox");
  if (data.passwordOn && data.password) {
    shown.appendChild(make("span", null, data.password));
    const copy = make("button", "ib");
    copy.type = "button";
    copy.setAttribute("aria-label", S.ui.copyPassword);
    copy.appendChild(glyph("copy"));
    copy.addEventListener("click", async () => {
      try {
        await W.navigator.clipboard.writeText(data.password);
        toast(S.ui.passwordCopied);
      } catch {
        toast(data.password);
      }
    });
    shown.appendChild(copy);
    const change = make("button", "ib");
    change.type = "button";
    change.setAttribute("aria-label", S.ui.changePassword);
    change.appendChild(glyph("pencil"));
    change.addEventListener("click", openEditor);
    shown.appendChild(change);
    part.appendChild(shown);
  }
  return part;
}

/** Indexing, and why it is unavailable when it is. */
function indexingRow(data) {
  const why = data.access !== "link" ? S.ui.indexingInvited : data.passwordOn ? S.ui.indexingPassword : null;
  return switchRow(S.ui.indexing, why || S.ui.indexingOn, data.indexing, why !== null, (on) =>
    void accessWrite("general", { indexing: on }),
  );
}

/**
 * Everyone but the owner. A member sees their role with the request beside it,
 * the list and who opens the site; someone by link sees who opens the site first,
 * their role by link with the request, and what the request does.
 */
function drawReader(el, data) {
  windowHead(el, S.ui.accessTitle, data);
  const body = make("div", "wb");
  const member = Boolean(data.members);
  if (!member) body.appendChild(accessLine(data, false));
  const mine = make("div", "arow");
  const words = make("span", "sl grow", member ? S.ui.yourRole : S.ui.yourLinkRole);
  words.appendChild(make("small", null, S.ui[ROLE_WORD[data.role]]));
  mine.appendChild(words);
  if (data.nextRole) mine.appendChild(requestPart(data, "access"));
  body.appendChild(mine);
  if (member) {
    body.appendChild(make("div", "sep"));
    body.appendChild(peopleList(data, false));
    body.appendChild(make("div", "sep"));
    body.appendChild(accessLine(data, false));
    body.appendChild(make("p", "mute", S.ui.managedByOwner));
  } else if (data.nextRole) {
    body.appendChild(make("p", "mute", data.signIn ? S.ui.requestHintGuest : S.ui.requestHintLink));
  }
  el.appendChild(body);
  windowFoot(el, data.link);
}

/**
 * The view role's window over "Comment": it says the role and that the owner
 * will choose one, and asks for access to the project — no role to pick.
 */
function drawRequest(el, data) {
  windowHead(el, S.ui.cantComment, null);
  const body = make("div", "wb");
  body.appendChild(make("p", "mute", S.ui.yourRole + ": " + S.ui[ROLE_WORD[data.role]] + ". " + S.ui.ownerChooses));
  if (data.nextRole) body.appendChild(requestPart(data, "request"));
  el.appendChild(body);
}

/**
 * "Request access to the project", or "Request sent" while one waits. The request
 * names no role — the owner picks it, with the next one chosen in advance. A
 * guest is offered sign-in first, and comes back to this window after it.
 */
function requestPart(data, kind) {
  const part = make("div", "arow req");
  if (data.requestPending) {
    part.appendChild(make("span", "sent", S.ui.requestSent));
    return part;
  }
  part.appendChild(
    windowButton(S.ui.requestAccessProject, () => {
      if (data.signIn) return askSignIn(part, data.signIn);
      void accessWrite("request", {}, kind);
    }, "go" + (kind === "request" ? " wide" : "")),
  );
  return part;
}

/** A guest's request starts with signing in; the gate brings them back to the window. */
function askSignIn(part, gate) {
  const url = new URL(gate);
  const back = new URL(location.href);
  back.searchParams.set(ACCESS_RETURN, "1");
  url.searchParams.set("next", sitePath(back.pathname) + back.search);
  const ask = askRow("ask", S.ui.signInToRequest, S.ui.cancel, S.ui.signIn, () => ask.remove(), () => openInTab(url.toString()));
  // Beside the role the request sits inside a row; the question goes under that row.
  const row = part.parentElement && part.parentElement.classList.contains("arow") ? part.parentElement : part;
  row.after(ask);
}

/**
 * Back from signing in to ask for access: the mark comes off the address and the
 * menu opens with the access window up. Before the first state call, as the handoff's.
 */
function takeAccessReturn() {
  if (!location.search || !history.replaceState) return false;
  const params = new URLSearchParams(location.search);
  if (!params.has(ACCESS_RETURN)) return false;
  params.delete(ACCESS_RETURN);
  const query = params.toString();
  history.replaceState(history.state, "", location.pathname + (query ? "?" + query : "") + (location.hash || ""));
  return true;
}
