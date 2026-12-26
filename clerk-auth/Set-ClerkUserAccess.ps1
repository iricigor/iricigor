#Requires -Version 7.0
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][ValidatePattern('^user_[A-Za-z0-9]+$')][string] $UserId,
    [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]{0,62}$')][string] $Application,
    [Parameter(Mandatory)][bool] $Allow,
    [bool] $Approved,
    [Parameter(Mandatory)][securestring] $SecretKey
)

function Invoke-ClerkUserRequest {
    param([string] $Method, [string] $UserId, [securestring] $SecretKey, [hashtable] $Body)
    $request = @{
        Method = $Method
        Uri = "https://api.clerk.com/v1/users/$UserId"
        Authentication = 'Bearer'
        Token = $SecretKey
        ErrorAction = 'Stop'
        Verbose = $false
        Debug = $false
    }
    if ($null -ne $Body) {
        $request.Uri += '/metadata'
        $request.ContentType = 'application/json'
        $request.Body = ConvertTo-Json -InputObject $Body -Depth 30 -Compress
    }
    try {
        $result = Invoke-RestMethod @request
        return ($result | ConvertTo-Json -Depth 30 | ConvertFrom-Json -AsHashtable)
    }
    catch {
        throw "Clerk $Method failed (HTTP $($_.Exception.Response.StatusCode)). Inspect the user before retrying; changes may be unconfirmed. Raw responses are suppressed."
    }
}

function Get-ClerkAccessPatch {
    param([hashtable] $User, [string] $Application, [bool] $Allow, [Nullable[bool]] $Approved)
    if (-not $User.ContainsKey('public_metadata') -or $User.public_metadata -isnot [hashtable]) {
        throw 'Clerk returned missing or malformed public_metadata.'
    }
    $metadata = $User.public_metadata
    $access = if ($metadata.ContainsKey('personalApps')) { $metadata.personalApps } else { @{} }
    if ($access -isnot [hashtable]) { throw 'personalApps must be an object. Repair metadata before updating.' }
    $apps = if ($access.ContainsKey('apps')) { $access.apps } else { @{} }
    if ($apps -isnot [hashtable]) { throw 'personalApps.apps must be an object. Repair metadata before updating.' }
    if ($null -eq $Approved -and $access.ContainsKey('approved') -and $access.approved -isnot [bool]) {
        throw 'personalApps.approved must be a boolean.'
    }
    # Clerk merges metadata recursively; send only the requested leaves to preserve other grants.
    $patch = @{ apps = @{ $Application = $Allow } }
    if ($null -ne $Approved) { $patch.approved = [bool]$Approved }
    elseif (-not $access.ContainsKey('approved')) { $patch.approved = $false }
    return @{ public_metadata = @{ personalApps = $patch } }
}

function Invoke-ClerkUserAccess {
    [CmdletBinding(SupportsShouldProcess)]
    param(
        [Parameter(Mandatory)][ValidatePattern('^user_[A-Za-z0-9]+$')][string] $UserId,
        [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]{0,62}$')][string] $Application,
        [Parameter(Mandatory)][bool] $Allow,
        [bool] $Approved,
        [Parameter(Mandatory)][securestring] $SecretKey
    )
    $ErrorActionPreference = 'Stop'
    if ($SecretKey.Length -eq 0) { throw 'Supply a Clerk backend secret key.' }
    $user = Invoke-ClerkUserRequest -Method GET -UserId $UserId -SecretKey $SecretKey
    if ($user.id -cne $UserId) { throw 'Clerk returned a different user.' }
    $approval = if ($PSBoundParameters.ContainsKey('Approved')) { $Approved } else { $null }
    $body = Get-ClerkAccessPatch -User $user -Application $Application -Allow $Allow -Approved $approval
    if (-not $PSCmdlet.ShouldProcess("$UserId / $Application", 'Update backend-controlled Clerk access metadata')) {
        return [pscustomobject]@{ Status = 'NotApplied'; UserId = $UserId; Application = $Application }
    }
    $null = Invoke-ClerkUserRequest -Method PATCH -UserId $UserId -SecretKey $SecretKey -Body $body
    $verified = Invoke-ClerkUserRequest -Method GET -UserId $UserId -SecretKey $SecretKey
    $actual = $verified.public_metadata.personalApps
    $expected = $body.public_metadata.personalApps
    if ($verified.id -cne $UserId -or $actual -isnot [hashtable] -or $actual.apps -isnot [hashtable] -or
        $actual.apps[$Application] -isnot [bool] -or $actual.apps[$Application] -ne $Allow -or
        ($expected.ContainsKey('approved') -and ($actual.approved -isnot [bool] -or $actual.approved -ne $expected.approved))) {
        throw 'Clerk read-back does not match. Inspect concurrent changes before retrying.'
    }
    [pscustomobject]@{
        Status = 'Verified'; UserId = $UserId; Application = $Application
        Approved = $actual.approved; Allow = $actual.apps[$Application]
    }
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-ClerkUserAccess @PSBoundParameters }
