---
title: Account Security and Access
tiers: [all]
---
# Account Security and Access

## Identity verification
Before discussing anything account-specific (engagements, hours, invoices, contracts) or making changes, support verifies the client using the account email **and** the 4-digit support PIN shown under **Client portal → Security → Support PIN**. After **3 failed attempts** verification is locked for the session, and the client resets the PIN by email.

Support never shares account details with an unverified person and never asks for passwords.

## Credentials and secrets
Never paste cloud credentials, API keys, passwords or private keys into chat or read them out on a call. Edward.co consultants receive access through the client's own identity provider or a time-limited role. If a secret was shared by mistake, the client should rotate it immediately.

## Client portal 2FA reset
A verified account owner can ask for a reset of two-factor authentication on the client portal. Support runs the `reset_2fa` action, which emails a reset link valid for 30 minutes. When the client's organisation enforces single sign-on (SSO), 2FA is managed by their identity provider and support refers the user to their IT admin.

## Security incidents
If a client reports suspected unauthorised access to their systems, or to systems Edward.co manages, support escalates immediately as **Severity 1 (security)**. The client should revoke active sessions and rotate any affected credentials while the on-call engineer responds.
