# Reusable Clerk authentication

Copy this folder into another project, or point your AI agent at it. Use one shared
**Personal Apps** Clerk application, Microsoft-only social login and one active
production instance; leave the automatically created development instance unused.
Each project keeps its own branding and resource permissions.

## Contents

- `Set-ClerkMicrosoftOAuth.ps1`: reconcile Entra; optionally export a DPAPI-encrypted secret.
- `Set-ClerkUserAccess.ps1`: grant/revoke app access through Clerk metadata.
- `prompts.md`: reusable setup, project integration, and user-management prompts.
- `Test-Toolkit.ps1`: offline checks; no cloud credentials or extra modules needed.

## Setup

Use the setup prompt first to select/create the shared Clerk production instance
and configure DNS. Obtain the **exact Microsoft redirect URI from Clerk**.
Install PowerShell 7, Azure CLI and Git. Sign in yourself with
`az login --tenant <tenant-guid> --allow-no-subscriptions`; Entra app-registration
permissions are required, but an Azure subscription is not.

Run from this folder:

```powershell
$setup = @{
    TenantId = '<tenant-guid>'
    RedirectUri = 'https://clerk.example.com/v1/oauth_callback'
    DisplayName = 'Personal Apps'
}
.\Set-ClerkMicrosoftOAuth.ps1 @setup -WhatIf
.\Set-ClerkMicrosoftOAuth.ps1 @setup
```

Save the returned `AppId` for subsequent `-AppId` runs. Name lookup adopts only
tagged registrations; explicit `AppId` authorizes adoption. Existing redirects,
claims and permissions are preserved; logout/sign-in settings are reconciled.

To create a secret, add `-CreateSecret -SecretOutputPath
"$env:LOCALAPPDATA\PersonalApps\microsoft-secret.xml"` after creating that private
directory **outside all Git checkouts**. Windows DPAPI binds the file to your
Windows user and machine. Never print/decrypt it into chat, tool arguments, logs
or Git. Transfer through a protected local process or enter the secret yourself
in Clerk; **these scripts do not automate secret transfer**.

Enable Microsoft with the client ID/secret, disable other login methods and test
a real login. `-RotateSecret` adds a replacement; test it before manually deleting
old credentials. Renew before expiry. Scripts never sign in, grant admin consent
or retry mutations. `-WhatIf` reads but never writes. Inspect uncertain operations
and reserved output files before retrying; avoid transcripts/HTTP tracing.

## Family access

Sign-in is **not access approval**. Manage this backend-controlled `public_metadata`
in Clerk or with the script:

```json
{
  "personalApps": {
    "approved": true,
    "apps": { "photos": true, "recipes": false }
  }
}
```

Find the exact user ID in the selected production instance after sign-in:

```powershell
$key = Read-Host 'Clerk production secret key' -AsSecureString
.\Set-ClerkUserAccess.ps1 -UserId user_example -Application photos -Allow $true -Approved $true -SecretKey $key -WhatIf
.\Set-ClerkUserAccess.ps1 -UserId user_example -Application photos -Allow $true -Approved $true -SecretKey $key
.\Set-ClerkUserAccess.ps1 -UserId user_example -Application photos -Allow $false -SecretKey $key
Remove-Variable key
```

Omit `-Approved` to preserve approval (default false); use `-Approved $false` to
revoke globally. Other metadata/grants are preserved. Avoid concurrent same-grant
edits. Public metadata is user-readable but backend-writable; store no secrets.

Use the integration prompt in each project: verify tokens/issuer/exact frontend
origins, fetch current user metadata, and require **both** `approved === true`
and `apps[appSlug] === true` before any protected data/media. Missing, malformed
or string flags deny access. Never trust `unsafe_metadata` or client-side checks.
Keep resource ownership checks. Caches, JWT approval claims and long-lived URLs
delay revocation; even fresh checks cannot retract downloads or in-flight work.

Prefer shared subdomains. Unrelated domains need satellite configuration and may
need a paid plan; verify entitlement. Default-deny approval is not invite-only
sign-up. DNS ownership, consent and real login checks may require you.

Run `pwsh -NoProfile -File .\Test-Toolkit.ps1` for offline checks.

References: [Microsoft social connection](https://clerk.com/docs/guides/configure/auth-strategies/social-connections/microsoft),
[production deployment](https://clerk.com/docs/guides/development/deployment/production),
[user metadata](https://clerk.com/docs/guides/users/extending).
