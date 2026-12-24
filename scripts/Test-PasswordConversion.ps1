<#
.SYNOPSIS
    Find out how your external tenant handles moving a customer from emailed codes to a password.

.DESCRIPTION
    Microsoft's documentation leaves some of this open, so run this in a TEST tenant before you turn
    on password requests. It creates a few accounts at example.com, tries each step on them, runs
    Convert-EmailCodeAccount.ps1 for real, undoes it, and then deletes every account it created.
    It never touches an account it didn't create. No email is sent.

    Preview by default; pass -Apply to run it.

.PARAMETER TenantId
    Test tenant ID GUID.
.PARAMETER Apply
    Create the test accounts and run the checks.

.EXAMPLE
    .\scripts\Test-PasswordConversion.ps1 -TenantId <test-tenant-id> -Apply
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$graph = 'https://graph.microsoft.com/v1.0'
$beta = 'https://graph.microsoft.com/beta'
$convert = Join-Path $PSScriptRoot 'Convert-EmailCodeAccount.ps1'
$history = Join-Path $PSScriptRoot '../.conversion-history'
$reference = 'TESTT-TESTT'
$run = [guid]::NewGuid().ToString('N').Substring(0, 8)
$created = [System.Collections.ArrayList]::new()

# Graph's errors include every response header. Keep only its code and message.
function Get-GraphError($Failure) {
    $text = "$($Failure.Exception.Message) $($Failure.ErrorDetails.Message)".Trim()
    if ($text -match '(?s)\{"error":.*\}') {
        try { $detail = ($Matches[0] | ConvertFrom-Json).error; return "$($detail.code): $($detail.message)" } catch { $detail = $null }
    }
    return ($text -split '\r?\nHTTP/')[0]
}
# Changes can take a few seconds to show up, so retry when Graph can't find a new account yet.
function Invoke-Graph([string]$Method, [string]$Uri, $Body) {
    $request = @{ Method = $Method; Uri = $Uri }
    if ($null -ne $Body) { $request.Body = $Body }
    for ($try = 1; ; $try++) {
        try { return Invoke-MgGraphRequest @request } catch {
            if ($try -ge 8 -or "$($_.Exception.Message) $($_.ErrorDetails.Message)" -notmatch 'NotFound|\b404\b') { throw }
            Start-Sleep -Seconds 3
        }
    }
}
function Add-Result([string]$Question, [scriptblock]$Check) {
    try { $answer = & $Check } catch { $answer = "No. $(Get-GraphError $_)" }
    Write-Host "- $Question"
    Write-Host "    $answer"
}
function Get-TestUser([string]$Id) { return Invoke-Graph GET "$graph/users/${Id}?`$select=id,accountEnabled,mail,proxyAddresses,identities" }
function Get-Address([string]$Name) { return "conversion-$run-$Name@example.com" }
function New-CodeAccount([string]$Name) {
    $address = Get-Address $Name
    $user = Invoke-Graph POST "$graph/users" @{
        accountEnabled = $true; displayName = "Conversion test $run $Name"; mail = $address
        identities = @(@{ signInType = 'federated'; issuer = 'mail'; issuerAssignedId = $address })
    }
    [void]$created.Add("$($user.id)")
    Get-TestUser $user.id | Out-Null
    return "$($user.id)"
}
function New-PasswordAccount([string]$Name) {
    $address = Get-Address $Name
    $user = Invoke-Graph POST "$graph/users" @{
        accountEnabled = $true; displayName = "Conversion test $run $Name password"; mail = $address
        identities = @(@{ signInType = 'emailAddress'; issuer = $domain; issuerAssignedId = $address })
        passwordProfile = @{ password = "$([guid]::NewGuid())aA1!"; forceChangePasswordNextSignIn = $false }
        passwordPolicies = 'DisablePasswordExpiration'
    }
    [void]$created.Add("$($user.id)")
    return "$($user.id)"
}
function Get-PlainIdentities($User) {
    return @($User.identities | ForEach-Object { @{ signInType = "$($_.signInType)"; issuer = "$($_.issuer)"; issuerAssignedId = "$($_.issuerAssignedId)" } })
}
# Graph may refuse this for the first few seconds of a new account's life, so measure how long it takes.
function Wait-MethodAccess([string]$Id) {
    for ($try = 0; ; $try++) {
        try { Invoke-Graph GET "$graph/users/$Id/authentication/emailMethods" | Out-Null; return $try * 3 } catch {
            if ($try -ge 10) { throw }
            Start-Sleep -Seconds 3
        }
    }
}
function Test-Original([string]$Id, [string]$Address) {
    $user = Get-TestUser $Id
    $code = @($user.identities | Where-Object { $_.issuer -eq 'mail' -and $_.issuerAssignedId -eq $Address })
    return [bool]($user.accountEnabled -and $user.mail -eq $Address -and $code.Count)
}
function Test-Holds($User, [string]$Address) { return @($User.proxyAddresses | Where-Object { ("$_" -replace '^smtp:', '') -eq $Address }).Count -gt 0 }

if (-not $Apply) {
    Write-Host "Preview only. With -Apply, this creates about six accounts at example.com in tenant $TenantId, tests them and deletes them."
    Write-Host 'Use a test tenant.'
    return
}

Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
Connect-MgGraph -ContextScope Process -TenantId $TenantId -NoWelcome -Scopes @('Directory.Read.All', 'User.ReadWrite.All',
    'User.ManageIdentities.All', 'User.EnableDisableAccount.All', 'User.RevokeSessions.All', 'UserAuthenticationMethod.ReadWrite.All') | Out-Null
try {
    if ((Get-MgContext).TenantId -ne "$TenantId") { throw "Connected to a different tenant than $TenantId." }
    $tenant = @((Invoke-Graph GET "$graph/organization?`$select=id,displayName,tenantType,verifiedDomains").value)[0]
    if ($tenant.tenantType -ne 'CIAM') { throw 'Expected an External ID external tenant (tenantType CIAM).' }
    $domain = "$(@($tenant.verifiedDomains | Where-Object { $_.isInitial })[0].name)"
    Write-Host "Tenant: $($tenant.displayName) ($TenantId)"

    $first = New-CodeAccount 'one'
    $before = Get-TestUser $first
    Write-Host "Created a test account that signs in with emailed codes: $first"

    $script:access = $false
    Add-Result 'Can you manage the reset email of a new customer?' {
        try { $waited = Wait-MethodAccess $first } catch {
            $cause = Get-GraphError $_
            $roles = @((Invoke-Graph GET "$graph/me/transitiveMemberOf/microsoft.graph.directoryRole?`$select=displayName").value | ForEach-Object { "$($_.displayName)" })
            return "No. You need the Authentication Administrator role, active now, in this tenant. Your active roles: $(if ($roles.Count) { $roles -join ', ' } else { 'none' }). Graph said: $cause"
        }
        $script:access = $true
        if ($waited) { "Yes, about $waited seconds after the account was created" } else { 'Yes, straight away' }
    }
    Add-Result 'Can a password sign-in be added to the same account? (Microsoft says no. If yes, the object ID could stay the same.)' {
        $added = (Get-PlainIdentities $before) + @{ signInType = 'emailAddress'; issuer = $domain; issuerAssignedId = Get-Address 'one' }
        Invoke-Graph PATCH "$graph/users/$first" @{ identities = $added } | Out-Null
        Invoke-Graph PATCH "$graph/users/$first" @{ identities = (Get-PlainIdentities $before) } | Out-Null
        'YES. Stop here and tell the project: conversion can be much simpler.'
    }
    Add-Result 'Can the address for emailed codes be changed?' {
        $changed = @(Get-PlainIdentities $before | ForEach-Object { if ($_.issuer -eq 'mail') { $_.issuerAssignedId = Get-Address 'two' }; $_ })
        Invoke-Graph PATCH "$graph/users/$first" @{ identities = $changed } | Out-Null
        'Yes'
    }
    Add-Result 'Does changing mail free the old address?' {
        Invoke-Graph PATCH "$graph/users/$first" @{ mail = (Get-Address 'two') } | Out-Null
        if (Test-Holds (Get-TestUser $first) (Get-Address 'one')) { 'No, it stays in proxyAddresses' } else { 'Yes' }
    }
    Add-Result 'Is a new account with that old address refused?' {
        try { New-PasswordAccount 'one' | Out-Null } catch {
            $cause = Get-GraphError $_
            if ($cause -match 'already exists') { return 'Yes, because the first account still holds it' }
            throw
        }
        'No, it was created'
    }
    Add-Result 'Can the beta API free the old address?' {
        $keep = @((Get-TestUser $first).proxyAddresses | Where-Object { ("$_" -replace '^smtp:', '') -ne (Get-Address 'one') } | ForEach-Object { "$_" })
        Invoke-Graph PATCH "$beta/users/$first" @{ proxyAddresses = $keep } | Out-Null
        if (Test-Holds (Get-TestUser $first) (Get-Address 'one')) { 'No, Graph accepted the change but kept the address' } else { 'Yes' }
    }
    Add-Result 'Does deleting the old account free its address? (An alternative, but it can only be undone for 30 days.)' {
        $id = New-CodeAccount 'three'
        Invoke-Graph DELETE "$graph/users/$id" | Out-Null
        New-PasswordAccount 'three' | Out-Null
        'Yes'
    }

    Write-Host ''
    if (-not $script:access) {
        Write-Host 'The conversion was not tried, because you cannot manage the reset email. Fix that and run this again.'
        return
    }
    Write-Host 'Running Convert-EmailCodeAccount.ps1 on another test account.'
    $customer = New-CodeAccount 'four'
    $address = Get-Address 'four'
    Wait-MethodAccess $customer | Out-Null
    $script:converted = $false
    $target = @{ TenantId = $TenantId; UserId = $customer; UseCurrentConnection = $true; Apply = $true }
    $recordPath = Join-Path $history "$customer.json"
    Add-Result 'Does the whole conversion work?' {
        & $convert @target -Reference $reference 3>$null 6>$null | Out-Null
        $script:converted = $true
        $new = Get-TestUser "$((Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json).newUserId)"
        [void]$created.Add("$($new.id)")
        $old = Get-TestUser $customer
        if ($old.accountEnabled -or $old.mail -eq $address -or (Test-Holds $old $address)) { return 'No, the old account still holds the address or is enabled' }
        if (-not @($new.identities | Where-Object { $_.signInType -eq 'emailAddress' -and $_.issuerAssignedId -eq $address }).Count) { return 'No, the new account has no password sign-in' }
        'Yes'
    }
    if ($script:converted) {
        Add-Result 'Can it be undone?' {
            & $convert @target -Undo 3>$null 6>$null | Out-Null
            if (Test-Original $customer $address) { 'Yes' } else { 'No, the old account is not as it was' }
        }
    } else {
        Add-Result 'Did the failed conversion leave the original account as it was?' {
            if (Test-Original $customer $address) { 'Yes' } else { 'No' }
        }
    }
} finally {
    Write-Host ''
    if (Test-Path -LiteralPath $history) {
        # The conversion may have failed after it created its new account.
        foreach ($id in @($created)) {
            $file = Join-Path $history "$id.json"
            if (-not (Test-Path -LiteralPath $file)) { continue }
            $newId = "$((Get-Content -LiteralPath $file -Raw | ConvertFrom-Json).newUserId)"
            if ($newId -and $newId -notin $created) { [void]$created.Add($newId) }
            Remove-Item -LiteralPath $file
        }
    }
    foreach ($id in $created) {
        # Some were already deleted by the checks above.
        try { Invoke-MgGraphRequest -Method DELETE -Uri "$graph/users/$id" | Out-Null } catch {
            if ("$($_.Exception.Message) $($_.ErrorDetails.Message)" -notmatch 'NotFound|\b404\b') { Write-Warning "Delete test account $id by hand: $(Get-GraphError $_)" }
        }
    }
    Write-Host "Deleted the test accounts. They stay under Deleted users for 30 days, named 'Conversion test $run'."
    Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null
}
Write-Host ''
Write-Host 'This cannot test signing in. Follow "Test it as a customer" in docs/PASSWORD-CONVERSION.md for that.'
