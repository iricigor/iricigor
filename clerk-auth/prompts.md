# Copy-and-use prompts

Replace placeholders before sending. Never include secret values.

## 1. Set up the shared identity service

```text
Use the clerk-auth toolkit in this repository to set up reusable authentication
for my personal applications. Read its README and scripts first.

Brand: Personal Apps
Parent domain: <owned-parent-domain>
Clerk application ID: <existing-id-or-create-new>
Entra tenant ID: <tenant-guid>
Entra application/client ID: <existing-id-or-create-new>

Use Clerk MCP for discovery and supported configuration, and PowerShell for the
Microsoft registration. Discover the current tool schemas and configuration
before editing; do not guess provider fields or create duplicates. Reuse the
explicitly selected shared app, not any gallery-specific app by assumption.
Create/use one production instance; leave Clerk's development instance unused.
Use Microsoft social login (personal plus work/school accounts), not enterprise
SSO. Disable every other login method, including password/email-code methods,
only on the selected instance after confirming Microsoft is configured.
Use neutral Clerk and Microsoft consent branding. Obtain the exact provider
redirect URI from Clerk. Use the script's WhatIf first, then apply the requested
setup. Keep each website's trusted frontend origins exact.

Check production domain/DNS requirements and current plan limits, particularly
shared subdomains versus unrelated-domain satellites. Do not purchase upgrades
or modify unrelated DNS/apps. Ask for human sign-in/consent or missing decisions
when necessary; do not assume an Azure account is authenticated.

Use explicit secret creation only when needed, with encrypted output outside
Git. Never print credentials, include them in chat/MCP arguments, logs or commits.
Transfer secrets only through a protected local process using a documented
supported API, or let me enter them in the provider dashboard. Do not silently
claim that the script performs this transfer. Inspect uncertain mutations before
retrying. Verify configuration by read-back and request a real Microsoft sign-in
check; clearly separate automated checks from human checks still outstanding.

Use the README's default-deny personalApps metadata model for approval. Account
creation is not access approval. Do not grant any users access during setup.
Report non-secret IDs, production endpoints and remaining actions.
```

## 2. Integrate another project

```text
Integrate this project with my existing shared Personal Apps Clerk production
instance. Read clerk-auth/README.md and inspect the project's framework and
existing authentication before changing anything.

App slug: <lowercase-app-slug>
Frontend origin(s): <exact-https-origins>
Clerk publishable key: <production-publishable-key>
Clerk issuer/frontend API: <production-instance-endpoint>
Backend secret source: <environment-variable-or-secret-store-name-not-value>

Do not create a new Clerk app, development deployment, user directory or Entra
registration. Use current official Clerk SDK guidance for this framework,
including production custom/satellite domain settings when applicable.
Keep app branding local; use Microsoft-only sign-in through the shared instance.
Preserve existing app-specific membership and resource ownership rules.

Every protected backend route must validate the session token with the official
SDK, the expected issuer/instance and this app's exact authorized parties/origins.
Never accept a user ID from client input as the authenticated identity. Fetch
the current Clerk user server-side and require public_metadata.personalApps
.approved === true AND .apps[the configured app slug] === true. Missing,
malformed or string-valued flags deny access. Do not trust unsafe_metadata,
email matching, client-side authorization, or stale JWT approval claims.
Check verified-email requirements appropriate to the current application and
Microsoft flow; do not weaken its existing checks.

Use 401 for unauthenticated requests and 403 plus "Access not granted" for
authenticated but unapproved users. Fail closed on Clerk lookup errors while
surfacing a service error through the project's normal logging/error handling.
Never leak backend keys into frontend bundles or logs. Cover protected media,
downloads, background/API paths and existing app-specific permissions. Do not
use metadata caches or long-lived public/signed URLs that bypass revocation.

Add focused tests for valid approved access, unapproved/missing/string flags,
wrong issuer/origin, unauthorized resource ownership, lookup failure and the
next request after revocation. Use the project's existing test tools. Document
non-secret deployment settings and any real sign-in checks still needed.
```

## 3. Approve or revoke access

```text
Manage access in the existing shared Personal Apps Clerk production instance.
Read clerk-auth/README.md. Use Clerk MCP with discovered current schemas, or
Set-ClerkUserAccess.ps1 with a securely supplied backend key.

Clerk application/instance: <explicit-production-app-and-instance>
Clerk user ID: <exact-user-id>
App slug: <lowercase-app-slug>
App access: <true-or-false>
Global approval: <preserve-or-true-or-false>

Verify the user belongs to the selected instance before writing. If the supplied
identity is ambiguous, ask rather than granting a guessed account. Never print
full user records, emails or secrets. Update only the requested leaves under
public_metadata.personalApps: approved and apps[app slug]. Preserve every other
grant/metadata field; use backend-controlled metadata, never unsafe_metadata.
Omitted global approval preserves its value, defaulting to false if missing.
Read back and verify exact boolean values. Do not retry uncertain writes blindly.
Do not create users, alter login providers, or revoke sessions unless asked.
Report the effective grant and note that backends must check fresh metadata:
revocation cannot retract downloaded content or cancel in-flight requests.
```
