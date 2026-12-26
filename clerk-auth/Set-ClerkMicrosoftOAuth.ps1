#Requires -Version 7.0
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][guid] $TenantId,
    [Parameter(Mandatory)][uri] $RedirectUri,
    [guid] $AppId = [guid]::Empty,
    [ValidateNotNullOrEmpty()][string] $DisplayName = 'Personal Apps',
    [ValidateNotNullOrEmpty()][string] $RegistrationTag = 'PersonalApps:Clerk:Microsoft',
    [switch] $CreateSecret,
    [switch] $RotateSecret,
    [string] $SecretOutputPath,
    [ValidateRange(1, 365)][int] $SecretLifetimeDays = 180
)

function Invoke-AzureCliJson {
    param([string[]] $Arguments)
    $output = & az @Arguments --only-show-errors --output json 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "Azure CLI failed (exit $LASTEXITCODE). Check your tenant login and directory permissions. No login is attempted."
    }
    try { return ($output -join "`n" | ConvertFrom-Json -AsHashtable -ErrorAction Stop) }
    catch { throw 'Azure CLI returned invalid JSON. Raw responses are suppressed.' }
}

function Invoke-MicrosoftGraph {
    param([string] $Method, [string] $Uri, [hashtable] $Body)
    if (-not $Uri.StartsWith('https://graph.microsoft.com/v1.0/', [StringComparison]::Ordinal)) {
        throw 'Refusing a request outside public Microsoft Graph v1.0.'
    }
    $request = @{
        Method = $Method
        Uri = $Uri
        Headers = @{ Authorization = "Bearer $script:MicrosoftGraphToken" }
        ErrorAction = 'Stop'
        Verbose = $false
        Debug = $false
    }
    if ($null -ne $Body) {
        $request.ContentType = 'application/json'
        $request.Body = ConvertTo-Json -InputObject $Body -Depth 50 -Compress
    }
    try {
        $response = Invoke-RestMethod @request
        if ($null -ne $response) {
            return ($response | ConvertTo-Json -Depth 50 | ConvertFrom-Json -AsHashtable)
        }
    }
    catch {
        throw "Microsoft Graph $Method failed (HTTP $($_.Exception.Response.StatusCode)). Inspect the registration before retrying; configuration may be incomplete. Raw responses are suppressed."
    }
}

function Get-GraphCollection {
    param([string] $Uri)
    do {
        $page = Invoke-MicrosoftGraph -Method GET -Uri $Uri
        if (-not $page.ContainsKey('value')) { throw 'Microsoft Graph returned an incomplete collection.' }
        foreach ($item in $page.value) { $item }
        $Uri = $page['@odata.nextLink']
    } while ($Uri)
}

function Get-ClerkMicrosoftPatch {
    param([hashtable] $Application, [hashtable[]] $SignInPermissions, [string] $Callback)
    $patch = @{}
    if ($Application.signInAudience -cne 'AzureADandPersonalMicrosoftAccount') {
        $patch.signInAudience = 'AzureADandPersonalMicrosoftAccount'
    }
    $web = if ($Application.web) { $Application.web.Clone() } else { @{} }
    $webChanged = $false
    if (@($web.redirectUris) -cnotcontains $Callback) {
        $web.redirectUris = @($web.redirectUris | Where-Object { $null -ne $_ }) + $Callback
        $webChanged = $true
    }
    if ($web.logoutUrl -cne $Callback) { $web.logoutUrl = $Callback; $webChanged = $true }
    $implicit = if ($web.implicitGrantSettings) { $web.implicitGrantSettings.Clone() } else { @{} }
    foreach ($flag in @('enableAccessTokenIssuance', 'enableIdTokenIssuance')) {
        if ($implicit[$flag] -ne $true) { $implicit[$flag] = $true; $webChanged = $true }
    }
    $web.implicitGrantSettings = $implicit
    if ($webChanged) { $patch.web = $web }
    $api = if ($Application.api) { $Application.api.Clone() } else { @{} }
    if ($api.acceptMappedClaims -ne $true -or $api.requestedAccessTokenVersion -ne 2) {
        $api.acceptMappedClaims = $true
        $api.requestedAccessTokenVersion = 2
        $patch.api = $api
    }
    $optional = if ($Application.optionalClaims) { $Application.optionalClaims.Clone() } else { @{} }
    $claimsChanged = $false
    foreach ($type in @('idToken', 'accessToken')) {
        $claims = @($optional[$type] | Where-Object { $null -ne $_ })
        foreach ($name in @('email', 'xms_edov')) {
            if (@($claims | Where-Object { $_.name -ceq $name }).Count -eq 0) {
                $claims += @{ name = $name; source = $null; essential = $false; additionalProperties = @() }
                $claimsChanged = $true
            }
        }
        $optional[$type] = $claims
    }
    if ($claimsChanged) { $patch.optionalClaims = $optional }
    $resources = @($Application.requiredResourceAccess | Where-Object { $null -ne $_ })
    $graphResources = @($resources | Where-Object { $_.resourceAppId -eq '00000003-0000-0000-c000-000000000000' })
    if ($graphResources.Count -gt 1) { throw 'Resolve duplicate Microsoft Graph permission entries manually.' }
    $graph = if ($graphResources.Count) { $graphResources[0].Clone() } else {
        @{ resourceAppId = '00000003-0000-0000-c000-000000000000'; resourceAccess = @() }
    }
    $access = @($graph.resourceAccess | Where-Object { $null -ne $_ })
    $permissionsChanged = $false
    foreach ($permission in $SignInPermissions) {
        if (@($access | Where-Object { $_.id -eq $permission.id -and $_.type -eq 'Scope' }).Count -eq 0) {
            $access += @{ id = $permission.id; type = 'Scope' }
            $permissionsChanged = $true
        }
    }
    if ($permissionsChanged) {
        $graph.resourceAccess = $access
        $patch.requiredResourceAccess = @($resources | Where-Object { $_.resourceAppId -ne $graph.resourceAppId }) + $graph
    }
    return $patch
}

function Get-MicrosoftApplication {
    param([string] $ObjectId)
    $select = 'id,appId,displayName,tags,signInAudience,web,api,optionalClaims,requiredResourceAccess,passwordCredentials'
    $application = Invoke-MicrosoftGraph -Method GET -Uri "https://graph.microsoft.com/v1.0/applications/$ObjectId`?`$select=$select"
    if (-not $application.id -or -not $application.appId -or -not $application.ContainsKey('passwordCredentials')) {
        throw 'Microsoft Graph returned an incomplete application or credential inventory.'
    }
    return $application
}

function Invoke-ClerkMicrosoftSetup {
    [CmdletBinding(SupportsShouldProcess)]
    param(
        [Parameter(Mandatory)][guid] $TenantId,
        [Parameter(Mandatory)][uri] $RedirectUri,
        [guid] $AppId = [guid]::Empty,
        [string] $DisplayName = 'Personal Apps',
        [string] $RegistrationTag = 'PersonalApps:Clerk:Microsoft',
        [switch] $CreateSecret,
        [switch] $RotateSecret,
        [string] $SecretOutputPath,
        [ValidateRange(1, 365)][int] $SecretLifetimeDays = 180
    )
    $ErrorActionPreference = 'Stop'
    if ($TenantId -eq [guid]::Empty) { throw 'Select a non-empty tenant GUID.' }
    if (-not $RedirectUri.IsAbsoluteUri -or $RedirectUri.Scheme -cne 'https' -or
        $RedirectUri.UserInfo -or $RedirectUri.Query -or $RedirectUri.Fragment -or
        $RedirectUri.AbsolutePath -cne '/v1/oauth_callback') {
        throw 'Supply the exact HTTPS /v1/oauth_callback redirect URI from Clerk, without credentials, query or fragment.'
    }
    if ($CreateSecret -and $RotateSecret) { throw 'Choose CreateSecret or RotateSecret, not both.' }
    $secretRequested = $CreateSecret -or $RotateSecret
    if ($secretRequested -and -not $IsWindows) { throw 'Secret export requires Windows DPAPI and PowerShell 7.' }
    if ($secretRequested -and -not $SecretOutputPath) { throw 'Secret creation requires an explicit private SecretOutputPath outside Git.' }
    if (-not $secretRequested -and $SecretOutputPath) { throw 'SecretOutputPath requires CreateSecret or RotateSecret.' }
    if ($secretRequested) {
        $fullSecretPath = [IO.Path]::GetFullPath($SecretOutputPath)
        $parent = Split-Path -Parent $fullSecretPath
        if (-not (Test-Path -LiteralPath $parent -PathType Container)) { throw 'Create the private output directory first.' }
        $toolkitRoot = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
        if ($fullSecretPath.StartsWith($toolkitRoot, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Secret output must be outside this toolkit.'
        }
        $gitRoot = & git -C $parent rev-parse --show-toplevel 2>$null
        if ($LASTEXITCODE -eq 0 -and $gitRoot) { throw 'Secret output must be outside every Git checkout.' }
        if (Test-Path -LiteralPath $fullSecretPath) { throw 'Secret output exists; it will never be overwritten.' }
    }
    if (-not (Get-Command az -ErrorAction SilentlyContinue)) { throw 'Install Azure CLI first. This script does not install tools or sign in.' }
    if ((Invoke-AzureCliJson -Arguments @('cloud', 'show')).name -ne 'AzureCloud') {
        throw 'Only AzureCloud (public Microsoft Graph) is supported.'
    }
    $token = Invoke-AzureCliJson -Arguments @('account', 'get-access-token', '--tenant', "$TenantId", '--resource-type', 'ms-graph')
    if ($token.tenant -ne "$TenantId" -or -not $token.accessToken) { throw 'No Graph token for the explicitly selected tenant.' }
    $script:MicrosoftGraphToken = $token.accessToken
    $token = $null
    try {
        $filter = if ($AppId -ne [guid]::Empty) { "appId eq '$AppId'" } else {
            "displayName eq '$($DisplayName.Replace("'", "''"))'"
        }
        $matches = @(Get-GraphCollection -Uri "https://graph.microsoft.com/v1.0/applications?`$filter=$([uri]::EscapeDataString($filter))&`$select=id,appId,displayName,tags")
        if ($matches.Count -gt 1) { throw 'Multiple registrations match. Supply AppId; nothing was changed.' }
        if ($AppId -ne [guid]::Empty -and -not $matches.Count) { throw 'AppId was not found; nothing was created.' }
        if ($AppId -eq [guid]::Empty -and $matches.Count -and @($matches[0].tags) -cnotcontains $RegistrationTag) {
            throw 'An unmarked registration uses this name. Supply AppId to explicitly adopt it, or choose a unique name.'
        }
        $application = if ($matches.Count) { Get-MicrosoftApplication -ObjectId $matches[0].id } else { @{} }
        $credentials = @($application.passwordCredentials | Where-Object { $null -ne $_ })
        if ($CreateSecret -and $credentials.Count) { throw 'A credential already exists. Inspect it, then explicitly RotateSecret if needed.' }
        if ($RotateSecret -and -not $credentials.Count) { throw 'No credential to rotate. Use CreateSecret.' }
        $principals = @(Get-GraphCollection -Uri "https://graph.microsoft.com/v1.0/servicePrincipals?`$filter=appId%20eq%20%2700000003-0000-0000-c000-000000000000%27&`$select=oauth2PermissionScopes")
        if ($principals.Count -ne 1) { throw 'Cannot resolve the Microsoft Graph permission catalog.' }
        $permissions = foreach ($name in @('openid', 'profile', 'email')) {
            $scope = @($principals[0].oauth2PermissionScopes | Where-Object { $_.value -ceq $name -and $_.isEnabled })
            if ($scope.Count -ne 1 -or -not $scope[0].id) { throw "Cannot resolve Graph scope $name." }
            @{ id = $scope[0].id; type = 'Scope' }
        }
        $callback = $RedirectUri.AbsoluteUri
        $patch = Get-ClerkMicrosoftPatch -Application $application -SignInPermissions $permissions -Callback $callback
        foreach ($resource in $application.requiredResourceAccess) {
            foreach ($access in $resource.resourceAccess) {
                if ($resource.resourceAppId -ne '00000003-0000-0000-c000-000000000000' -or
                    $access.type -ne 'Scope' -or $access.id -notin @($permissions.id)) {
                    Write-Warning 'Non-sign-in permissions are preserved. Review broader consent; prefer a dedicated registration.'
                }
            }
        }
        $changed = -not $matches.Count -or $patch.Count -gt 0
        if (($changed -or $secretRequested) -and -not $PSCmdlet.ShouldProcess("$TenantId / $DisplayName", 'Reconcile Microsoft registration and explicitly requested credential')) {
            return [pscustomobject]@{ Status = 'NotApplied'; AppId = $application.appId }
        }
        if (-not $matches.Count) {
            $patch.displayName = $DisplayName
            $patch.tags = @($RegistrationTag)
            $created = Invoke-MicrosoftGraph -Method POST -Uri 'https://graph.microsoft.com/v1.0/applications' -Body $patch
            if (-not $created.id -or -not $created.appId) { throw 'Creation unconfirmed. Inspect Entra before retrying.' }
            $application = Get-MicrosoftApplication -ObjectId $created.id
        }
        elseif ($patch.Count) {
            $null = Invoke-MicrosoftGraph -Method PATCH -Uri "https://graph.microsoft.com/v1.0/applications/$($application.id)" -Body $patch
            $application = Get-MicrosoftApplication -ObjectId $application.id
        }
        if ((Get-ClerkMicrosoftPatch -Application $application -SignInPermissions $permissions -Callback $callback).Count) {
            throw 'Read-back does not match. Inspect Entra; no secret was created.'
        }
        if ($secretRequested) {
            # Reserve the output before requesting a one-time credential; never overwrite or retry.
            $stream = [IO.File]::Open($fullSecretPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
            try {
                $credential = Invoke-MicrosoftGraph -Method POST -Uri "https://graph.microsoft.com/v1.0/applications/$($application.id)/addPassword" -Body @{
                    passwordCredential = @{ displayName = 'Clerk Microsoft'; endDateTime = [datetimeoffset]::UtcNow.AddDays($SecretLifetimeDays).ToString('o') }
                }
                if (-not $credential.secretText -or -not $credential.keyId -or -not $credential.endDateTime) { throw 'Incomplete password response.' }
                $exportedKeyId = $credential.keyId
                $export = [pscustomobject]@{
                    TenantId = "$TenantId"; AppId = $application.appId; KeyId = $credential.keyId
                    ExpiresUtc = $credential.endDateTime
                    Secret = ConvertTo-SecureString -String $credential.secretText -AsPlainText -Force
                }
                $bytes = [Text.Encoding]::UTF8.GetBytes([System.Management.Automation.PSSerializer]::Serialize($export))
                $stream.Write($bytes, 0, $bytes.Length)
                $stream.Flush($true)
                $credential = $null
                $export = $null
            }
            catch { throw 'Secret creation/export unconfirmed. A credential may exist. Inspect Entra and the reserved encrypted file before retrying. No old credentials were removed.' }
            finally { $stream.Dispose() }
            $application = Get-MicrosoftApplication -ObjectId $application.id
            if (@($application.passwordCredentials | Where-Object { $_.keyId -eq $exportedKeyId }).Count -ne 1) {
                throw 'Exported credential not confirmed in Entra. Inspect before retrying.'
            }
            foreach ($existing in $credentials) {
                if (@($application.passwordCredentials | Where-Object { $_.keyId -eq $existing.keyId }).Count -ne 1) {
                    throw 'An old credential disappeared. Inspect concurrent changes.'
                }
            }
        }
        foreach ($credential in $application.passwordCredentials) {
            if ([datetimeoffset]$credential.endDateTime -le [datetimeoffset]::UtcNow.AddDays(30)) {
                Write-Warning "Credential $($credential.keyId) expires at $($credential.endDateTime). Update Clerk before expiry."
            }
        }
        [pscustomobject]@{
            Status = if ($changed) { 'Configured' } elseif ($secretRequested) { 'SecretAdded' } else { 'Unchanged' }
            TenantId = "$TenantId"; AppId = $application.appId; ObjectId = $application.id
            RedirectUri = $callback; SecretCreated = [bool]$secretRequested
            Credentials = @($application.passwordCredentials | ForEach-Object {
                [pscustomobject]@{ KeyId = $_.keyId; ExpiresUtc = $_.endDateTime }
            })
        }
    }
    finally { $script:MicrosoftGraphToken = $null }
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-ClerkMicrosoftSetup @PSBoundParameters }
