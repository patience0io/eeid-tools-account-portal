<#
.SYNOPSIS
    Move one customer from emailed sign-in codes to a password, after they asked for it in the portal.

.DESCRIPTION
    Read docs/PASSWORD-CONVERSION.md first. Preview by default; pass -Apply to write.

    Microsoft Graph doesn't allow adding a password sign-in to an account that only uses emailed codes,
    so most customers get a NEW account with a NEW object ID. The old account is disabled and renamed,
    never deleted. An account that already has a username or email with a password is changed in place.

    Run it in two parts. The first creates the new account. The second (-Finish) copies group
    memberships, and only after the customer has signed in, set up MFA and given you the reference.

.PARAMETER TenantId
    External tenant ID GUID.
.PARAMETER UserId
    Object ID of the customer's original account, from the password request.
.PARAMETER Reference
    First run: the reference from the password request, after you found it in the API's logs.
    With -Finish: the reference the CUSTOMER gives you. Never tell it to them.
.PARAMETER Finish
    Give the new account the old account's group memberships.
.PARAMETER Undo
    Bring the old account back and disable the new one.
.PARAMETER UseCurrentConnection
    Use the Microsoft Graph connection already open in this session, and leave it open.
.PARAMETER Apply
    Write the changes.

.EXAMPLE
    .\scripts\Convert-EmailCodeAccount.ps1 -TenantId <tenant-id> -UserId <object-id> -Reference <reference>
.EXAMPLE
    .\scripts\Convert-EmailCodeAccount.ps1 -TenantId <tenant-id> -UserId <object-id> -Reference <reference> -Finish -Apply
.EXAMPLE
    .\scripts\Convert-EmailCodeAccount.ps1 -TenantId <tenant-id> -UserId <object-id> -Undo -Apply
#>
[CmdletBinding(DefaultParameterSetName = 'Convert')]
param(
    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [Parameter(Mandatory = $true)]
    [guid]$UserId,

    [Parameter(Mandatory = $true, ParameterSetName = 'Convert')]
    [Parameter(Mandatory = $true, ParameterSetName = 'Finish')]
    [string]$Reference,

    [Parameter(Mandatory = $true, ParameterSetName = 'Finish')]
    [switch]$Finish,

    [Parameter(Mandatory = $true, ParameterSetName = 'Undo')]
    [switch]$Undo,

    [switch]$UseCurrentConnection,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$graph = 'https://graph.microsoft.com/v1.0'
$beta = 'https://graph.microsoft.com/beta'
$resetEmailId = '3ddfcfc8-9383-446f-83cc-3ab9be4be18f'
$profileProperties = 'displayName', 'givenName', 'surname', 'jobTitle', 'companyName', 'department', 'officeLocation', 'employeeId',
    'streetAddress', 'city', 'state', 'postalCode', 'country', 'usageLocation', 'preferredLanguage', 'mobilePhone', 'businessPhones',
    'otherMails', 'ageGroup', 'consentProvidedForMinor'
$strongMethods = 'phone', 'softwareOath', 'microsoftAuthenticator', 'fido2'

function ConvertTo-Reference([string]$Text) { return ($Text -replace '[\s-]', '').ToUpperInvariant() }
if (-not $Undo -and (ConvertTo-Reference $Reference) -notmatch '^[2-9A-HJKMNP-Z]{10}$') {
    throw 'That is not a reference from the portal. It has ten letters and numbers, such as ABCDE-23456.'
}

# Graph's errors include every response header. Keep only its code and message.
function Get-GraphError($Failure) {
    $text = "$($Failure.Exception.Message) $($Failure.ErrorDetails.Message)".Trim()
    if ($text -match '(?s)\{"error":.*\}') {
        try { $detail = ($Matches[0] | ConvertFrom-Json).error; return "$($detail.code): $($detail.message)" } catch { $detail = $null }
    }
    return ($text -split '\r?\nHTTP/')[0]
}

# A new account can take a few seconds to exist everywhere, so -New waits for it. Until then Graph may also
# answer 403. Assert-MethodAccess has already shown that the admin is allowed to do this.
function Invoke-Graph([string]$Method, [string]$Uri, $Body, [switch]$New) {
    $request = @{ Method = $Method; Uri = $Uri }
    if ($null -ne $Body) { $request.Body = $Body }
    for ($try = 1; ; $try++) {
        try { return Invoke-MgGraphRequest @request } catch {
            if (-not $New -or $try -ge 8 -or (Get-GraphError $_) -notmatch 'NotFound|\b404\b|accessDenied|\b403\b') { throw }
            Start-Sleep -Seconds 3
        }
    }
}

function Get-AllPages([string]$Uri) {
    while ($Uri) {
        $page = Invoke-Graph GET $Uri
        $page.value
        $Uri = $page.'@odata.nextLink'
    }
}

function Test-Type($Identity, [string]$Type) { return "$($Identity.signInType)" -eq $Type }
# Records are read back from a file, and Graph needs plain hashtables.
function Copy-Identity($Identity, [string]$NewValue) {
    return @{
        signInType = "$($Identity.signInType)"; issuer = "$($Identity.issuer)"
        issuerAssignedId = if ($NewValue) { $NewValue } else { "$($Identity.issuerAssignedId)" }
    }
}
function Test-HoldsAddress($Addresses, [string]$Address) {
    return @($Addresses | Where-Object { ("$_" -replace '^smtp:', '') -eq $Address }).Count -gt 0
}

function Get-Account([string]$Id) {
    $select = @('id', 'accountEnabled', 'userType', 'mail', 'proxyAddresses', 'identities', 'onPremisesSyncEnabled') + $profileProperties
    return Invoke-Graph GET "$graph/users/${Id}?`$select=$($select -join ',')"
}

function Get-CustomAttributes([string]$Id) {
    $names = @()
    try {
        $defined = Invoke-Graph POST "$graph/directoryObjects/getAvailableExtensionProperties" @{ isSyncedFromOnPremises = $false }
        $names = @($defined.value | Where-Object { 'User' -in $_.targetObjects } | ForEach-Object { $_.name })
    } catch { Write-Warning "Custom attributes could not be listed: $(Get-GraphError $_)" }
    $found = @{}
    for ($i = 0; $i -lt $names.Count; $i += 15) {
        $batch = $names[$i..([Math]::Min($i + 14, $names.Count - 1))]
        $values = Invoke-Graph GET "$graph/users/${Id}?`$select=$($batch -join ',')"
        foreach ($name in $batch) { if ($null -ne $values.$name) { $found[$name] = $values.$name } }
    }
    return $found
}

function Get-Memberships([string]$Id) {
    $select = 'id,displayName,groupTypes,isAssignableToRole,mailEnabled,securityEnabled'
    foreach ($item in Get-AllPages "$graph/users/$Id/memberOf?`$select=$select") {
        if ($item.'@odata.type' -eq '#microsoft.graph.directoryRole') { throw "This account is an administrator ($($item.displayName)). Handle it by hand." }
        if ($item.'@odata.type' -ne '#microsoft.graph.group') { continue }
        $why = if ('DynamicMembership' -in $item.groupTypes) { 'its rule decides who is a member' }
        elseif ($item.isAssignableToRole) { 'it can hold administrator roles' }
        elseif ($item.mailEnabled -and 'Unified' -notin $item.groupTypes) { 'Graph cannot change mail-enabled groups' }
        @{ id = "$($item.id)"; name = "$($item.displayName)"; skip = "$why" }
    }
}

function Get-OtherOwners([string]$Address, [string]$Issuer, [string]$Id) {
    $value = $Address.Replace("'", "''")
    $filters = @(foreach ($name in 'mail', $Issuer) { "identities/any(c:c/issuerAssignedId eq '$value' and c/issuer eq '$name')" })
    $filters += "mail eq '$value'", "proxyAddresses/any(p:p eq 'smtp:$value')"
    $ids = foreach ($filter in $filters) {
        Get-AllPages "$graph/users?`$select=id&`$filter=$([uri]::EscapeDataString($filter))" | ForEach-Object { "$($_.id)" }
    }
    return @($ids | Where-Object { $_ -ne $Id } | Select-Object -Unique)
}

# Reading and setting sign-in methods needs a role of its own. Find out before anything is changed.
function Assert-MethodAccess([string]$Id) {
    try { Invoke-Graph GET "$graph/users/$Id/authentication/emailMethods" | Out-Null } catch {
        $cause = Get-GraphError $_
        if ($cause -notmatch 'accessDenied|Authorization|Forbidden|\b403\b') { throw }
        $roles = 'unknown'
        try {
            $names = @(Get-AllPages "$graph/me/transitiveMemberOf/microsoft.graph.directoryRole?`$select=displayName" | ForEach-Object { "$($_.displayName)" })
            $roles = if ($names.Count) { $names -join ', ' } else { 'none' }
        } catch { Write-Verbose 'The active roles could not be read.' }
        throw "You can't manage this customer's sign-in methods, so nothing was changed. You need the Authentication Administrator role, active now, in this tenant. Your active roles: $roles. Graph said: $cause"
    }
}

function Set-ResetEmail([string]$Id, [string]$Address) {
    $uri = "$graph/users/$Id/authentication/emailMethods"
    $current = @((Invoke-Graph GET $uri -New).value)[0]
    if (-not $current) { Invoke-Graph POST $uri @{ emailAddress = $Address } -New | Out-Null }
    elseif ($current.emailAddress -ne $Address) { Invoke-Graph PATCH "$uri/$resetEmailId" @{ emailAddress = $Address } | Out-Null }
}

# Disable an account and free its address. The name is unique, short enough for Entra's 64 characters,
# and .invalid can never receive mail. The original values stay in the record.
function Set-Aside([string]$Id, [string]$Address) {
    $account = Get-Account $Id
    $archived = "$Id@archived.invalid"
    Invoke-Graph PATCH "$graph/users/$Id" @{ accountEnabled = $false } | Out-Null
    Invoke-Graph POST "$graph/users/$Id/revokeSignInSessions" | Out-Null
    $identities = @(foreach ($item in $account.identities) {
        if ($item.issuerAssignedId -eq $Address) { Copy-Identity $item $archived } else { Copy-Identity $item }
    })
    Invoke-Graph PATCH "$graph/users/$Id" @{ identities = $identities } | Out-Null
    if ($account.mail -eq $Address) { Invoke-Graph PATCH "$graph/users/$Id" @{ mail = $archived } | Out-Null }
    # Changing mail keeps the old address in proxyAddresses, where it blocks every other account.
    # Only the beta API can remove it, and not in the same request as mail.
    $addresses = @((Invoke-Graph GET "$graph/users/${Id}?`$select=proxyAddresses").proxyAddresses | Where-Object { $_ })
    if (Test-HoldsAddress $addresses $Address) {
        $keep = @($addresses | Where-Object { -not (Test-HoldsAddress @($_) $Address) } | ForEach-Object { "$_" })
        Invoke-Graph PATCH "$beta/users/$Id" @{ proxyAddresses = $keep } | Out-Null
    }
}

function Restore-Account($Record) {
    $old = $Record.before
    if ($Record.newUserId) { Set-Aside $Record.newUserId $Record.address }
    $uri = "$graph/users/$($old.id)"
    Invoke-Graph PATCH $uri @{ identities = @($old.identities | ForEach-Object { Copy-Identity $_ }) } | Out-Null
    if ($Record.inPlace) { return }
    # Enable it before the contact address, so a problem there doesn't keep the customer out.
    Invoke-Graph PATCH $uri @{ accountEnabled = [bool]$old.accountEnabled } | Out-Null
    if ($old.mail) { Invoke-Graph PATCH $uri @{ mail = "$($old.mail)" } | Out-Null }
    # The customer can sign in again by now, so tidying the other addresses must not stop the script.
    $wanted = @($old.proxyAddresses | Where-Object { $_ } | ForEach-Object { "$_" })
    try {
        $current = @((Invoke-Graph GET "${uri}?`$select=proxyAddresses").proxyAddresses | Where-Object { $_ })
        if ((($wanted | Sort-Object) -join '|') -ne (($current | Sort-Object) -join '|')) {
            Invoke-Graph PATCH "$beta/users/$($old.id)" @{ proxyAddresses = $wanted } | Out-Null
        }
    } catch { Write-Warning "proxyAddresses could not be put back exactly: $(Get-GraphError $_)" }
}

$folder = Join-Path $PSScriptRoot '../.conversion-history'
$recordPath = Join-Path $folder "$UserId.json"
function Save-Record($Record) { $Record | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $recordPath -Encoding utf8 }
$record = $null
if (Test-Path -LiteralPath $recordPath) { $record = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json }
if ($Finish -or $Undo) {
    if (-not $record) { throw "There is no record of this conversion at $recordPath. Use the computer it was started on, or copy the record from there." }
    if ($record.tenant -ne "$TenantId") { throw 'That record belongs to a different tenant.' }
    if ($record.state -eq 'undone') { throw 'This conversion was already undone.' }
}
elseif ($record -and $record.state -ne 'undone') { throw "This account already has a conversion ($($record.state)). Use -Finish or -Undo." }
if ($Finish) {
    if ($record.state -ne 'converted') { throw "This conversion is $($record.state), so it cannot be finished." }
    if ((ConvertTo-Reference $Reference) -ne $record.reference) { throw 'The reference does not match. Do not continue until the customer gives you the one shown in the portal.' }
}

Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
if (-not $UseCurrentConnection) {
    $scopes = @('Directory.Read.All')
    if ($Finish) { $scopes += 'UserAuthenticationMethod.Read.All' }
    if ($Apply -and $Finish) { $scopes += 'GroupMember.ReadWrite.All' }
    if ($Apply -and -not $Finish) {
        $scopes += 'User.ReadWrite.All', 'User.ManageIdentities.All', 'User.EnableDisableAccount.All', 'User.RevokeSessions.All',
            'UserAuthenticationMethod.ReadWrite.All'
    }
    # Keep admin tokens in this process only, and drop them when the script ends.
    Connect-MgGraph -ContextScope Process -TenantId $TenantId -Scopes $scopes -NoWelcome | Out-Null
}
try {
    $context = Get-MgContext
    if ($context.TenantId -ne $TenantId.ToString()) { throw "Connected tenant $($context.TenantId) does not match $TenantId." }
    $tenant = @((Invoke-Graph GET "$graph/organization?`$select=id,displayName,tenantType").value)[0]
    if ($tenant.id -ne $TenantId.ToString() -or $tenant.tenantType -ne 'CIAM') {
        throw 'Expected an External ID external tenant (tenantType CIAM).'
    }
    Write-Host "Tenant: $($tenant.displayName) ($TenantId)"

    if ($Undo) {
        Write-Host "Bring back the original account $UserId for $($record.address)."
        if ($record.newUserId) { Write-Host "Disable and rename the new account $($record.newUserId). Anything saved under it stays there." }
        if (-not $Apply) { Write-Host 'Preview only.'; return }
        Restore-Account $record
        $record.state = 'undone'
        Save-Record $record
        Write-Host 'Undone. The customer signs in with emailed codes again.'
        return
    }

    if ($Finish) {
        if ($record.inPlace) {
            Write-Host 'This account was changed in place and kept its groups. Nothing is left to do.'
            if ($Apply) { $record.state = 'finished'; Save-Record $record }
            return
        }
        Assert-MethodAccess "$($record.newUserId)"
        # Someone who only controls the mailbox could set the password. MFA and the reference show it's the customer.
        $methods = @(Get-AllPages "$graph/users/$($record.newUserId)/authentication/methods" | ForEach-Object {
            "$($_.'@odata.type')" -replace '^#microsoft\.graph\.', '' -replace 'AuthenticationMethod$', ''
        })
        if (-not @($methods | Where-Object { $_ -in $strongMethods }).Count) {
            throw 'The customer has not set up MFA on the new account yet. Ask them to sign in to the portal first.'
        }
        # Read the groups again, in case someone changed them since the first run.
        $groups = @(Get-Memberships "$UserId")
        $has = @(Get-Memberships "$($record.newUserId)" | ForEach-Object { $_.id })
        $add = @($groups | Where-Object { -not $_.skip -and $_.id -notin $has })
        Write-Host "New account: $($record.newUserId) ($($record.address))"
        Write-Host "Add to $($add.Count) groups:"
        foreach ($group in $add) { Write-Host "  $($group.name) ($($group.id))" }
        foreach ($role in $record.appRoles) { Write-Host "Assign by hand: $role" }
        if (-not $Apply) { Write-Host 'Preview only.'; return }
        foreach ($group in $add) {
            Invoke-Graph POST "$graph/groups/$($group.id)/members/`$ref" @{ '@odata.id' = "$graph/directoryObjects/$($record.newUserId)" } | Out-Null
            Write-Host "Added to $($group.name)"
        }
        $record.state = 'finished'
        Save-Record $record
        Write-Host 'Finished. Keep the old account disabled until you are sure nothing else needs it.'
        return
    }

    $account = Get-Account "$UserId"
    $identities = @($account.identities)
    $code = @($identities | Where-Object { (Test-Type $_ 'federated') -and $_.issuer -eq 'mail' })
    $directory = @($identities | Where-Object { Test-Type $_ 'userPrincipalName' })
    $emails = @($identities | Where-Object { Test-Type $_ 'emailAddress' })
    $usernames = @($identities | Where-Object { Test-Type $_ 'userName' })
    if ($account.onPremisesSyncEnabled) { throw 'This account is synced from another directory. Change it there.' }
    if (-not $account.accountEnabled) { throw 'This account is disabled. Find out why before you convert it.' }
    if ($code.Count -ne 1) { throw 'This account does not sign in with emailed codes, or uses more than one address for them.' }
    $address = "$($code[0].issuerAssignedId)"
    if ($directory.Count -ne 1 -or $usernames.Count -gt 1 -or $emails.Count -gt 1 -or
        $identities.Count -ne (2 + $emails.Count + $usernames.Count) -or @($emails | Where-Object { $_.issuerAssignedId -ne $address }).Count) {
        throw 'This account has other sign-in methods, such as Google or a second address. Handle it by hand.'
    }
    $issuer = "$($directory[0].issuer)"
    $inPlace = $emails.Count + $usernames.Count -gt 0
    $groups = @(Get-Memberships "$UserId")
    $others = @(Get-OtherOwners $address $issuer "$UserId")
    if ($others.Count) { throw "Another account already uses this address: $($others -join ', '). Resolve that first." }
    # This list also covers roles that come from groups. Those follow the groups.
    $appRoles = @(Get-AllPages "$graph/users/$UserId/appRoleAssignments" | Where-Object { $_.principalId -eq "$UserId" } |
        ForEach-Object { "$($_.resourceDisplayName) (role $($_.appRoleId))" })
    $custom = if ($inPlace) { @{} } else { Get-CustomAttributes "$UserId" }

    Write-Host "Customer: $($account.displayName), $address ($UserId)"
    if ($inPlace) {
        Write-Host 'This account already has a password sign-in, so it is changed in place and keeps its object ID.'
        Write-Host "It will sign in with $address and a password, instead of emailed codes."
    } else {
        Write-Host 'A NEW account replaces this one, with a NEW object ID. Apps that store data under the old one will not find it.'
        Write-Host "The old account is disabled and renamed to $UserId@archived.invalid. It is not deleted."
        Write-Host "Profile details to copy: $((@($profileProperties | Where-Object { $account.$_ }) + @($custom.Keys)) -join ', ')"
        Write-Host 'Later, with -Finish, these groups are copied:'
        foreach ($group in $groups) { Write-Host "  $($group.name)$(if ($group.skip) { " - NOT copied, because $($group.skip)" })" }
        foreach ($role in $appRoles) { Write-Host "NOT copied, assign by hand: $role" }
        Write-Host 'NOT copied: MFA methods and data stored in your apps.'
    }
    if (-not $Apply) { Write-Host 'Preview only.'; return }

    Assert-MethodAccess "$UserId"
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    if ($record) { Move-Item -LiteralPath $recordPath -Destination (Join-Path $folder "$UserId-$(Get-Date -Format yyyyMMddHHmmssfff).json") }
    $record = @{
        tenant = "$TenantId"; reference = ConvertTo-Reference $Reference; state = 'started'; address = $address; inPlace = $inPlace
        newUserId = ''; before = $account; customAttributes = $custom; groups = $groups; appRoles = $appRoles
        startedBy = "$($context.Account)"; started = (Get-Date).ToUniversalTime().ToString('o')
    }
    Save-Record $record
    Write-Host "Record: $recordPath"
    try {
        $signIn = @{ signInType = 'emailAddress'; issuer = $issuer; issuerAssignedId = $address }
        if ($inPlace) {
            $kept = @($identities | Where-Object { $_.issuer -ne 'mail' } | ForEach-Object { Copy-Identity $_ })
            if (-not $emails.Count) { $kept += $signIn }
            Invoke-Graph PATCH "$graph/users/$UserId" @{ identities = $kept } | Out-Null
            Set-ResetEmail "$UserId" $address
            Invoke-Graph POST "$graph/users/$UserId/revokeSignInSessions" | Out-Null
        } else {
            Set-Aside "$UserId" $address
            # Nobody ever sees this password. The customer replaces it on Microsoft's reset page.
            $bytes = New-Object byte[] 32
            $random = [Security.Cryptography.RandomNumberGenerator]::Create()
            $random.GetBytes($bytes)
            $random.Dispose()
            $body = @{
                accountEnabled = $true
                identities = @($signIn)
                mail = $address
                passwordProfile = @{ password = "$([Convert]::ToBase64String($bytes))aA1!"; forceChangePasswordNextSignIn = $false }
                passwordPolicies = 'DisablePasswordExpiration'
            }
            foreach ($name in $profileProperties) { if ($account.$name) { $body[$name] = $account.$name } }
            foreach ($name in $custom.Keys) { $body[$name] = $custom[$name] }
            $created = Invoke-Graph POST "$graph/users" $body
            $record.newUserId = "$($created.id)"
            Save-Record $record
            Set-ResetEmail $record.newUserId $address
        }
        $record.state = 'converted'
        Save-Record $record
    } catch {
        $cause = Get-GraphError $_
        Write-Warning "The conversion failed, so the original account is being restored. Cause: $cause"
        try {
            Restore-Account $record
            $record.state = 'undone'
            Save-Record $record
        } catch {
            throw "The conversion failed and the original account was NOT fully restored. The customer may be locked out. Run this script again with -Undo -Apply. Cause: $(Get-GraphError $_)"
        }
        throw "Nothing was converted, and the original account works as before. Cause: $cause"
    }

    if ($record.newUserId) { Write-Host "New account: $($record.newUserId)" }
    Write-Host ''
    Write-Host 'Tell the customer, without mentioning the reference:'
    Write-Host '  1. Close every browser window, then open the portal and enter the same email address.'
    Write-Host '  2. On the password page, select Forgot password? and choose a new password.'
    Write-Host '  3. Sign in and set up MFA.'
    if (-not $inPlace) {
        Write-Host '  4. Contact support again, with the reference the portal showed them.'
        Write-Host 'Then run this script with -Finish and the reference they give you.'
    }
} finally {
    if (-not $UseCurrentConnection) { Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null }
}
