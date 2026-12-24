<#
.SYNOPSIS
    Register or update the optional identity API in an Entra External ID external tenant.

.DESCRIPTION
    Creates the app registration the identity API uses to check customer tokens and to change
    usernames and sign-in emails. Its Microsoft Graph permissions apply to EVERY user in the
    tenant. Read docs/IDENTITY-CHANGES.md first. Preview by default; pass -Apply to write.

.PARAMETER TenantId
    External tenant ID GUID.
.PARAMETER PortalClientId
    Client ID of the portal SPA. It is the only app given access to this API.
.PARAMETER ClientId
    Required for updates. Omit only when creating the registration.
.PARAMETER CertificatePath
    Public certificate (.cer): exported from the API's Key Vault, or made for a lab by
    New-IdentityApiLabCert.ps1. Never pass a private key.
.PARAMETER GrantConsent
    Grant tenant-wide consent for the API's Graph permissions and the portal's access to the API.
.PARAMETER Apply
    Write the changes.

.EXAMPLE
    .\scripts\Register-IdentityApi.ps1 -TenantId <tenant-id> -PortalClientId <portal-client-id> -Apply
.EXAMPLE
    .\scripts\Register-IdentityApi.ps1 -TenantId <tenant-id> -PortalClientId <portal-client-id> -ClientId <api-client-id> -CertificatePath .\identity-api.cer -GrantConsent -Apply
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [Parameter(Mandatory = $true)]
    [guid]$PortalClientId,

    [guid]$ClientId,

    [string]$DisplayName = 'Account Portal for Entra External ID Identity API',

    [string]$CertificatePath,

    [switch]$GrantConsent,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$graph = 'https://graph.microsoft.com/v1.0'
$graphAppId = '00000003-0000-0000-c000-000000000000'
$scopeName = 'Identity.Change'

if ($ClientId -and $ClientId -eq $PortalClientId) { throw 'The API needs its own registration, separate from the portal.' }

$roleNames = @(
    'User.ManageIdentities.All'            # Change the username or sign-in email.
    # Graph refuses identity changes with the permission above alone, although it is documented for them.
    'User.ReadUpdate.All'
    'User.Read.All'                        # Read the account and check that a value is free.
    'UserAuthMethod-Email.ReadWrite.All'   # Move the password reset email to the new address.
    'User.RevokeSessions.All'              # Sign out other sessions after an email change.
)

$certificate = $null
if ($CertificatePath) {
    $file = (Resolve-Path -LiteralPath $CertificatePath).ProviderPath
    $certificate = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList $file
    # .NET reads only the certificate from a PEM file, so look for the key as text too.
    if ($certificate.HasPrivateKey -or [IO.File]::ReadAllText($file) -match 'PRIVATE KEY') { throw 'That file contains a private key. Use the .cer file with only the public certificate.' }
    if ($certificate.NotAfter -lt (Get-Date)) { throw 'That certificate has expired.' }
}

function Get-ServicePrincipal([string]$AppId, [string]$Select) {
    $result = Invoke-MgGraphRequest -Method GET -Uri "$graph/servicePrincipals?`$filter=appId eq '$AppId'&`$select=$Select"
    if (@($result.value).Count -gt 1 -or $result.'@odata.nextLink') { throw 'Ambiguous service principal lookup.' }
    return @($result.value)[0]
}

Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
$scopes = @('Organization.Read.All')
$scopes += if ($Apply) { 'Application.ReadWrite.All' } else { 'Application.Read.All' }
if ($GrantConsent -and $Apply) { $scopes += 'AppRoleAssignment.ReadWrite.All', 'DelegatedPermissionGrant.ReadWrite.All' }
elseif ($ClientId) { $scopes += 'Directory.Read.All' }
# Keep admin tokens in this process only, and drop them when the script ends.
Connect-MgGraph -ContextScope Process -TenantId $TenantId -Scopes $scopes -NoWelcome | Out-Null
try {
    $context = Get-MgContext
    if ($context.TenantId -ne $TenantId.ToString()) { throw "Connected tenant $($context.TenantId) does not match $TenantId." }
    $organization = Invoke-MgGraphRequest -Method GET -Uri "$graph/organization?`$select=id,displayName,tenantType"
    $tenant = @($organization.value)[0]
    if ($tenant.id -ne $TenantId.ToString() -or $tenant.tenantType -ne 'CIAM') {
        throw 'Expected an External ID external tenant (tenantType CIAM).'
    }

    $graphSp = Get-ServicePrincipal $graphAppId 'id,appId,appRoles'
    if (-not $graphSp) { throw 'Microsoft Graph service principal was not found in this tenant.' }
    $portalSp = Get-ServicePrincipal "$PortalClientId" 'id,appId,displayName'
    if (-not $portalSp) { throw 'The portal app was not found. Run scripts/Register-PortalSpa.ps1 -Apply first.' }
    $roleIds = [ordered]@{}
    foreach ($name in $roleNames) {
        $role = @($graphSp.appRoles) | Where-Object { $_.value -eq $name -and $_.isEnabled } | Select-Object -First 1
        if (-not $role) { throw "Microsoft Graph application permission $name was not found." }
        $roleIds[$name] = "$($role.id)"
    }

    $select = 'id,appId,displayName,signInAudience,api,optionalClaims,identifierUris,requiredResourceAccess,keyCredentials'
    $existing = $null
    $apiSp = $null
    if ($ClientId) {
        $lookup = Invoke-MgGraphRequest -Method GET -Uri "$graph/applications?`$filter=appId eq '$ClientId'&`$select=id,appId,signInAudience"
        $found = @($lookup.value)[0]
        if (@($lookup.value).Count -ne 1 -or $found.appId -ne $ClientId.ToString() -or $found.signInAudience -ne 'AzureADMyOrg') {
            throw 'Expected one matching single-tenant application.'
        }
        # Graph returns the public certificate data only when one application is read by ID.
        $existing = Invoke-MgGraphRequest -Method GET -Uri "$graph/applications/$($found.id)?`$select=$select"
        $apiSp = Get-ServicePrincipal "$ClientId" 'id,appId'
    } else {
        # The second name was used by earlier versions of this script.
        foreach ($name in @($DisplayName, 'Entra External ID Account Portal Identity API')) {
            $escaped = [uri]::EscapeDataString($name.Replace("'", "''"))
            $match = Invoke-MgGraphRequest -Method GET -Uri "$graph/applications?`$filter=displayName eq '$escaped'&`$select=id,appId"
            if (@($match.value).Count) { throw "Found $name ($(@($match.value)[0].appId)). Verify ownership and specify -ClientId to update." }
        }
    }

    $assigned = @()
    if ($apiSp) {
        $assignments = Invoke-MgGraphRequest -Method GET -Uri "$graph/servicePrincipals/$($apiSp.id)/appRoleAssignments"
        if ($assignments.'@odata.nextLink') { throw 'Review paginated permission assignments before continuing.' }
        $assigned = @($assignments.value | ForEach-Object { "$($_.resourceId)/$($_.appRoleId)" })
    }
    $wanted = @($roleIds.Values | ForEach-Object { "$($graphSp.id)/$_" })
    $unmanaged = @($assigned | Where-Object { $_ -notin $wanted })
    $requested = @(
        foreach ($resource in $existing.requiredResourceAccess) {
            foreach ($entry in $resource.resourceAccess) { "$($resource.resourceAppId)/$($entry.type)/$($entry.id)" }
        }
    )
    $unmanaged += @($requested | Where-Object { $_ -notin @($roleIds.Values | ForEach-Object { "$graphAppId/Role/$_" }) })

    Write-Host "Tenant: $($tenant.displayName) ($TenantId)"
    Write-Host "API registration: $(if ($existing) { "update $ClientId" } else { "create '$DisplayName'" })"
    Write-Host "Graph permissions over ALL users in this tenant: $($roleNames -join ', ')"
    Write-Host "Only $($portalSp.displayName) ($PortalClientId) gets $scopeName."
    if ($unmanaged) { throw "The API has permissions this script does not manage: $($unmanaged -join ', '). Remove them in the Entra admin center first." }
    if (-not $Apply) { Write-Host "Preview only. Grant consent: $GrantConsent."; return }

    $folder = Join-Path $PSScriptRoot '../.registration-history'
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    $log = Join-Path $folder "$([guid]::NewGuid()).json"
    @{ tenant = "$TenantId"; before = $existing; permissions = $roleNames } | ConvertTo-Json -Depth 20 |
        Set-Content -LiteralPath $log -Encoding utf8
    Write-Host "Snapshot: $log"

    $scope = @($existing.api.oauth2PermissionScopes) | Where-Object { $_.value -eq $scopeName } | Select-Object -First 1
    $body = @{
        displayName = $DisplayName
        signInAudience = 'AzureADMyOrg'
        api = @{
            requestedAccessTokenVersion = 2
            oauth2PermissionScopes = @(@{
                id = if ($scope) { "$($scope.id)" } else { [guid]::NewGuid().ToString() }
                value = $scopeName
                type = 'Admin'
                isEnabled = $true
                adminConsentDisplayName = 'Change own sign-in details'
                adminConsentDescription = 'Lets the account portal change the signed-in customer''s own username or sign-in email.'
            })
        }
        # The API refuses every request unless both of these are in the token.
        optionalClaims = @{ accessToken = @(@{ name = 'auth_time'; essential = $true }, @{ name = 'amr'; essential = $true }) }
        requiredResourceAccess = @(@{
            resourceAppId = $graphAppId
            resourceAccess = @($roleIds.Values | ForEach-Object { @{ id = $_; type = 'Role' } })
        })
    }
    if ($certificate) {
        $key = [Convert]::ToBase64String($certificate.RawData)
        # Keep unexpired certificates so the API keeps working while it is switched to the new one.
        $keep = @($existing.keyCredentials | Where-Object { $_ -and $_.key -and $_.key -ne $key -and [datetime]$_.endDateTime -gt (Get-Date) })
        $body.keyCredentials = $keep + @(@{
            type = 'AsymmetricX509Cert'; usage = 'Verify'; key = $key; displayName = $certificate.Subject
        })
    }
    if ($existing) {
        Invoke-MgGraphRequest -Method PATCH -Uri "$graph/applications/$($existing.id)" -Body $body | Out-Null
        Write-Host "Updated application $($existing.appId)"
    } else {
        $existing = Invoke-MgGraphRequest -Method POST -Uri "$graph/applications" -Body $body
        Write-Host "Created application $($existing.appId)"
    }
    $uri = "api://$($existing.appId)"
    if ($uri -notin @($existing.identifierUris)) {
        Invoke-MgGraphRequest -Method PATCH -Uri "$graph/applications/$($existing.id)" -Body @{ identifierUris = @($uri) } | Out-Null
    }
    if (-not $apiSp) {
        $apiSp = Invoke-MgGraphRequest -Method POST -Uri "$graph/servicePrincipals" -Body @{ appId = $existing.appId }
        Write-Host "Created service principal $($apiSp.id)"
    }

    if ($GrantConsent) {
        foreach ($name in $roleIds.Keys) {
            if ("$($graphSp.id)/$($roleIds[$name])" -in $assigned) { continue }
            Invoke-MgGraphRequest -Method POST -Uri "$graph/servicePrincipals/$($apiSp.id)/appRoleAssignments" -Body @{
                principalId = $apiSp.id; resourceId = $graphSp.id; appRoleId = $roleIds[$name]
            } | Out-Null
            Write-Host "Granted $name"
        }
        $grants = Invoke-MgGraphRequest -Method GET -Uri "$graph/oauth2PermissionGrants?`$filter=clientId eq '$($portalSp.id)' and resourceId eq '$($apiSp.id)' and consentType eq 'AllPrincipals'"
        if (-not @($grants.value).Count) {
            Invoke-MgGraphRequest -Method POST -Uri "$graph/oauth2PermissionGrants" -Body @{
                clientId = $portalSp.id; consentType = 'AllPrincipals'; resourceId = $apiSp.id; scope = $scopeName
            } | Out-Null
            Write-Host "Granted the portal $scopeName"
        }
    }

    Write-Host ''
    Write-Host "Identity API client ID: $($existing.appId)"
    Write-Host 'Use it as identityApi.apiClientId in Bicep and as VITE_IDENTITY_API_CLIENT_ID in the portal build.'
    if (-not $certificate) { Write-Host 'Next: create the certificate (Key Vault, or New-IdentityApiLabCert.ps1 for a lab), then run this again with -ClientId and -CertificatePath.' }
} finally {
    Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null
}
