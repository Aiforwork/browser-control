# Payment-class actions are not gated at all: measurement and proposal

Status: **OPEN, not implemented.** Measured 2026-11-26 against `feat/br15-wave2-borrow-actions-20261126`
(PR #97). This document exists because a question about approval retention exposed a hole one layer
below the feature being built.

---

## 1. The question that exposed it

The owner asked: for dangerous actions like automatic payment, should an approval be remembered until
the agent closes, or forever?

Both options assume an approval is asked for in the first place. It is not.

## 2. What the shipped default actually does

Measured with `checkPolicy` against `getPolicy()` on empty storage, `tabUrl` set to a checkout page:

| Action | Default verdict |
|---|---|
| `click` a "Pay" button | **ALLOWED, no prompt** |
| `click` a "Delete account" button with `submit:true` | **ALLOWED, no prompt** |
| `type` a card number into a field | **ALLOWED, no prompt** |
| `fill_form` with `submit:true` | **ALLOWED, no prompt** |
| `upload_file` | **ALLOWED, no prompt** |
| `navigate` to an arbitrary origin | **ALLOWED, no prompt** |
| `cookies:set` | `E_CONFIRM_REQUIRED` |
| `session_export` | `E_CONFIRM_REQUIRED` |

**6 of 8 needed no approval.** `DEFAULT_REQUIRE_CONFIRM` is exactly
`["cookies:set","cookies:delete","session_export"]` (`lib/policy.js` L5), and nothing else is gated.

`lib/capabilities.js` does compute a `destructive` flag, but measurement shows `destructive=false` for
`click`, `type`, `navigate`, `fill_form` and `upload_file`, and the flag is descriptive: no dispatch
path consults it to refuse or prompt. It is metadata, not a fence.

So "automatic payment" today is a `click` on a ref, and the extension performs it silently. The bug
is not that the approval window is too long; it is that there is no window.

## 3. Why "remember forever" must not be an option for this class

A remembered approval is a promise made about a *specific* action at a *specific* moment. Payment
breaks both:

- **The amount changes.** Approving 50,000 VND does not describe 50,000,000 VND.
- **The recipient changes.** The button may be the same; the transaction is not.
- **The page changes.** The agent re-reads the page every turn. A page that was benign when approved
  can be replaced by one that is not, and the approval survives it.

That is why card networks and banks do not offer "remember this merchant's next amount". The invariants
that make a remembered approval safe — same object, same effect, reversible — are exactly the ones a
payment lacks.

## 4. Proposal: two layers, and the second never covers the first

Layer 1 is the one that costs money today.

### Layer 1 — an irreversible set that is always asked and can never be remembered

Add a new policy list, `neverRemember` (or equivalent), consulted before `requireConfirmRemembered`
and never satisfiable by a stored approval. Candidate members, all of which are currently ungated:

| Trigger | Rationale |
|---|---|
| `fill_form` with `submit:true` | submits whatever the form does, including payment forms |
| `click` with `submit:true` | the explicit submit affordance |
| `upload_file` | moves a local file to a remote party, unrecoverable |
| `navigate` to an origin outside `allowedOrigins` | leaves the scope the user approved |

Open question that must be answered with measurement, not opinion: a bare `click` has no reliable
"this is a payment button" signal. Accessible name heuristics ("Pay", "Buy", "Đặt hàng", "Thanh toán")
are a guess and will produce both false positives and false negatives. It should not be sold as a
guarantee. The honest options are: (a) gate every `submit:true`, accept that a payment button without
`submit` is still ungated, and say so; or (b) require an explicit `confirm:true` on every `click` while
a "payments" classification exists only as a warning. Neither is free.

### Layer 2 — retention for everything else

Unchanged from the owner's decision: `(clientId, action)`, until the client disconnects. Never
forever. This applies only to actions that are reversible or repeatable, and per §1 of
`PLAN-BR15-WAVE2-AND-B6-APPROVAL.md` that is already implemented and measured.

## 5. Recommendation

Do not build layer 2 further until layer 1 exists. A remembered approval on an ungated action is
meaningless: there was never a prompt to remember, so `requireConfirmRemembered` silently does
nothing for `click`, which is the exact action that spends money.

Answer to the original question, stated plainly: **neither "until the agent closes" nor "forever" is
acceptable for payment.** A payment must be approved per transaction. The retention question only
applies to the class of actions where a stale approval cannot cause an unrecoverable loss.

## 5a. Decision taken 2026-11-26: not implemented yet

The owner reviewed §4 and chose **to record the finding and not build layer 1 in this pass**, so that
the in-flight work closes without growing. This is a decision, not an omission, and it is written here
because the alternative reading — that the gap was discovered and then forgotten — is worse than the
gap.

Consequence, stated without softening: until layer 1 ships, an agent driving this extension can click
a payment button with no prompt, and no policy setting prevents it except a `denied` entry the owner
writes by hand. Measured: `denied:["click"]` returns `E_POLICY_DENIED` for `click`, but `type` with a
card number, `fill_form` with `submit:true` and `navigate` to an arbitrary origin are still **ALLOWED**
under that same policy. So `denied` is not a mitigation for payments — it blocks one of four paths and
matches on tool/action name, not on what the button says or does. Denying `click` denies every click.

When this is picked up, §4 is the starting point and `submit:true` remains an untested proxy.

### 5b. The dangerous configuration, measured

Worth recording because it is reachable through the settings UI, not only through a hypothetical. An
owner who reads §4, adds `click` to `requireConfirm`, and then opts into remembering `click` gets:

```
click on a Pay button          -> E_CONFIRM_REQUIRED
approve 50,000 VND             -> allowed
click on a DIFFERENT button    -> ALLOWED without asking     <- the 50,000,000 scenario
```

The approval is keyed by `(clientId, "click")`. It carries no amount, no recipient and no element
identity, so it authorises **every subsequent click on that page and every other page** for that
client. Nothing in `checkPolicy` distinguishes the second button from the first.

So layer 1 must not be "add `click` to `requireConfirm`". It must be a set that is **refused
rememberability structurally** — a check that cannot be satisfied by a stored approval, regardless of
what the owner enables — otherwise the honest advice ("gate click") produces a worse outcome than the
current silence, because it looks safe.

Also measured: `requireConfirmRemembered: ["click"]` with an empty `requireConfirm` does nothing at
all. The first click is already allowed, so there is no prompt and nothing to remember — a policy that
appears to restrict `click` and restricts nothing.

## 6. What is not claimed here

- No live payment flow was exercised. The table above is `checkPolicy` output, which is the same
  function `enforcePolicy` calls, so it is the real gate — but no bank, no card, no merchant.
- No proposal in §4 is implemented, and none is measured.
- Whether `submit:true` is a sufficient proxy for "irreversible" is **untested**. It is a hypothesis
  with a stated falsifier: find a payment flow that completes without it.
