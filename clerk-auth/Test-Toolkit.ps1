#Requires -Version 7.0
$ErrorActionPreference = 'Stop'
$tenant = [guid]'11111111-1111-1111-1111-111111111111'
$callback = 'https://clerk.example.com/v1/oauth_callback'
. "$PSScriptRoot\Set-ClerkMicrosoftOAuth.ps1" -TenantId $tenant -RedirectUri $callback
. "$PSScriptRoot\Set-ClerkUserAccess.ps1" -UserId user_test -Application photos -Allow $true -SecretKey (ConvertTo-SecureString 'offline-placeholder' -AsPlainText -Force)

function Assert-True {
    param([bool] $Condition, [string] $Message)
    if (-not $Condition) { throw $Message }
}

function Assert-Throws {
    param([scriptblock] $Action, [string] $Expected)
    try { & $Action }
    catch {
        if ($_.Exception.Message -notlike "*$Expected*") { throw }
        return
    }
    throw "Expected failure: $Expected"
}

$permissions = @(
    @{ id = 'scope-openid'; type = 'Scope' }
    @{ id = 'scope-profile'; type = 'Scope' }
    @{ id = 'scope-email'; type = 'Scope' }
)
$original = @{
    signInAudience = 'AzureADMyOrg'
    web = @{ redirectUris = @('https://other.example.com/callback'); homePageUrl = 'https://example.com' }
    api = @{ oauth2PermissionScopes = @() }
    optionalClaims = @{ idToken = @(@{ name = 'existing' }) }
    requiredResourceAccess = @(@{ resourceAppId = 'another-api'; resourceAccess = @(@{ id = 'existing'; type = 'Scope' }) })
}
$before = ConvertTo-Json $original -Depth 30
$patch = Get-ClerkMicrosoftPatch -Application $original -SignInPermissions $permissions -Callback $callback
Assert-True ($patch.web.redirectUris -ccontains $callback) 'Missing parameterized callback.'
Assert-True ($patch.web.redirectUris -contains 'https://other.example.com/callback') 'Existing callback removed.'
Assert-True ($patch.web.homePageUrl -eq 'https://example.com') 'Unrelated web setting removed.'
Assert-True ($patch.optionalClaims.idToken.name -contains 'existing') 'Existing claim removed.'
Assert-True ($patch.optionalClaims.accessToken.name -contains 'xms_edov') 'Email verification claim missing.'
Assert-True ($patch.requiredResourceAccess.resourceAppId -contains 'another-api') 'Existing permission removed.'
Assert-True ((ConvertTo-Json $original -Depth 30) -ceq $before) 'Patch generation mutated its input.'
$configured = $original.Clone()
foreach ($key in $patch.Keys) { $configured[$key] = $patch[$key] }
Assert-True ((Get-ClerkMicrosoftPatch -Application $configured -SignInPermissions $permissions -Callback $callback).Count -eq 0) 'Rerun is not idempotent.'
Assert-Throws {
    Get-ClerkMicrosoftPatch -Application @{
        requiredResourceAccess = @(
            @{ resourceAppId = '00000003-0000-0000-c000-000000000000' }
            @{ resourceAppId = '00000003-0000-0000-c000-000000000000' }
        )
    } -SignInPermissions $permissions -Callback $callback
} 'duplicate'

# These mocks must intercept every cloud operation, including WhatIf reads.
function Invoke-AzureCliJson {
    param([string[]] $Arguments)
    if ($Arguments[0] -eq 'cloud') { return @{ name = 'AzureCloud' } }
    return @{ tenant = "$tenant"; accessToken = 'offline-placeholder' }
}
function az { throw 'Offline tests must not invoke Azure CLI.' }
$script:GraphWrites = 0
$script:GraphApp = $configured.Clone()
$script:GraphApp.id = 'object-test'
$script:GraphApp.appId = '22222222-2222-2222-2222-222222222222'
$script:GraphApp.passwordCredentials = @()
function Get-GraphCollection {
    param([string] $Uri)
    if ($Uri -like '*servicePrincipals*') {
        return @{ oauth2PermissionScopes = @(
            @{ value = 'openid'; id = 'scope-openid'; isEnabled = $true }
            @{ value = 'profile'; id = 'scope-profile'; isEnabled = $true }
            @{ value = 'email'; id = 'scope-email'; isEnabled = $true }
        ) }
    }
    return @{ id = $script:GraphApp.id; appId = $script:GraphApp.appId; tags = @('PersonalApps:Clerk:Microsoft') }
}
function Get-MicrosoftApplication { param([string] $ObjectId) return $script:GraphApp }
function Invoke-MicrosoftGraph {
    param([string] $Method, [string] $Uri, [hashtable] $Body)
    if ($Method -ne 'GET') { $script:GraphWrites++ }
    if ($Method -eq 'POST' -and $Uri.EndsWith('/addPassword')) {
        $credential = @{ keyId = 'test-key'; endDateTime = $Body.passwordCredential.endDateTime }
        $script:GraphApp.passwordCredentials += $credential
        return @{ keyId = $credential.keyId; endDateTime = $credential.endDateTime; secretText = 'offline-placeholder' }
    }
    elseif ($Method -eq 'PATCH') {
        foreach ($key in $Body.Keys) { $script:GraphApp[$key] = $Body[$key] }
    }
    else { throw "Unexpected mocked Graph request: $Method" }
}
$result = Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback
Assert-True ($result.Status -eq 'Unchanged' -and $script:GraphWrites -eq 0) 'Rerun wrote to Graph.'
$script:GraphApp.web.logoutUrl = 'https://wrong.example.com'
$result = Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback -WhatIf
Assert-True ($result.Status -eq 'NotApplied' -and $script:GraphWrites -eq 0) 'WhatIf wrote to Graph.'
$result = Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback
Assert-True ($result.Status -eq 'Configured' -and $script:GraphWrites -eq 1) 'Reconciliation not verified.'
Assert-True ($null -eq $script:MicrosoftGraphToken) 'Graph token retained.'
Assert-Throws { Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri 'http://clerk.example.com/v1/oauth_callback' } 'exact HTTPS'
Assert-Throws { Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri "$callback`?query=1" } 'exact HTTPS'
Assert-Throws { Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback -CreateSecret -RotateSecret } 'not both'
Assert-Throws { Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback -CreateSecret } 'SecretOutputPath'
if ($IsWindows) {
    Assert-Throws {
        Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback -CreateSecret -SecretOutputPath "$PSScriptRoot\must-not-exist.xml"
    } 'outside this toolkit'
    $testDirectory = Join-Path ([IO.Path]::GetTempPath()) "clerk-toolkit-$([guid]::NewGuid())"
    $null = [IO.Directory]::CreateDirectory($testDirectory)
    $secretPath = Join-Path $testDirectory 'test-secret.xml'
    try {
        $result = Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback -CreateSecret -SecretOutputPath $secretPath
        $export = Import-Clixml -LiteralPath $secretPath
        Assert-True ($result.SecretCreated -and $export.Secret -is [securestring]) 'DPAPI export not readable as SecureString.'
        Assert-True (-not (Get-Content -LiteralPath $secretPath -Raw).Contains('offline-placeholder')) 'Secret exported in plaintext.'
        Assert-Throws {
            Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback -CreateSecret -SecretOutputPath $secretPath
        } 'never be overwritten'
        Assert-Throws {
            Invoke-ClerkMicrosoftSetup -TenantId $tenant -RedirectUri $callback -CreateSecret -SecretOutputPath (Join-Path $testDirectory 'unused.xml')
        } 'already exists'
    }
    finally {
        if (Test-Path -LiteralPath $secretPath) { Remove-Item -LiteralPath $secretPath }
        Remove-Item -LiteralPath $testDirectory
    }
}

$user = @{ id = 'user_test'; public_metadata = @{
    unrelated = 'preserve'
    personalApps = @{ approved = $true; apps = @{ recipes = $true; photos = $false } }
} }
$body = Get-ClerkAccessPatch -User $user -Application photos -Allow $true -Approved $null
Assert-True (-not $body.public_metadata.personalApps.ContainsKey('approved')) 'Existing approval overwritten.'
Assert-True ($body.public_metadata.personalApps.apps.Count -eq 1) 'Unrelated grants sent for replacement.'
Assert-True ($user.public_metadata.personalApps.apps.photos -eq $false) 'Input user mutated.'
$newBody = Get-ClerkAccessPatch -User @{ public_metadata = @{} } -Application photos -Allow $true -Approved $null
Assert-True ($newBody.public_metadata.personalApps.approved -eq $false) 'New identity approved implicitly.'
$revocation = Get-ClerkAccessPatch -User $user -Application photos -Allow $false -Approved $false
Assert-True ($revocation.public_metadata.personalApps.approved -eq $false) 'Global revocation omitted.'
Assert-Throws { Get-ClerkAccessPatch -User @{ public_metadata = @{ personalApps = 'bad' } } -Application photos -Allow $true -Approved $null } 'must be an object'
Assert-Throws { Get-ClerkAccessPatch -User @{ public_metadata = @{ personalApps = @{ approved = 'true' } } } -Application photos -Allow $true -Approved $null } 'must be a boolean'

$script:ClerkUser = $user
$script:ClerkWrites = 0
$script:IgnoreClerkWrite = $false
function Invoke-ClerkUserRequest {
    param([string] $Method, [string] $UserId, [securestring] $SecretKey, [hashtable] $Body)
    if ($Method -eq 'PATCH') {
        $script:ClerkWrites++
        if (-not $script:IgnoreClerkWrite) {
            $update = $Body.public_metadata.personalApps
            foreach ($key in $update.apps.Keys) { $script:ClerkUser.public_metadata.personalApps.apps[$key] = $update.apps[$key] }
            if ($update.ContainsKey('approved')) { $script:ClerkUser.public_metadata.personalApps.approved = $update.approved }
        }
    }
    return $script:ClerkUser
}
$argsForAccess = @{
    UserId = 'user_test'; Application = 'photos'; Allow = $true
    SecretKey = ConvertTo-SecureString 'offline-placeholder' -AsPlainText -Force
}
$result = Invoke-ClerkUserAccess @argsForAccess -WhatIf
Assert-True ($result.Status -eq 'NotApplied' -and $script:ClerkWrites -eq 0) 'Access WhatIf wrote to Clerk.'
$result = Invoke-ClerkUserAccess @argsForAccess
Assert-True ($result.Status -eq 'Verified' -and $result.Approved -eq $true -and $result.Allow -eq $true) 'Grant not verified.'
Assert-True ($script:ClerkUser.public_metadata.personalApps.apps.recipes -eq $true -and $script:ClerkUser.public_metadata.unrelated -eq 'preserve') 'Unrelated metadata lost.'
$script:IgnoreClerkWrite = $true
Assert-Throws { Invoke-ClerkUserAccess @argsForAccess -Approved $false } 'read-back does not match'
Assert-Throws { Invoke-ClerkUserAccess @argsForAccess -Application '../invalid' } 'Cannot validate'

Write-Output 'Offline toolkit checks passed. No cloud resources were accessed.'
