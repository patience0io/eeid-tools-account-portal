<#
.SYNOPSIS
    Register or update the Lab or Production SPA for Account Portal for Entra External ID.

.DESCRIPTION
    Creates or updates a single-tenant SPA app registration in an Entra External ID
    external tenant, configures the redirect URI, requests least-privilege Graph and
    credential-management delegated permissions, optionally grants tenant-wide admin consent,
    and optionally links a password user flow. Preview by default; pass -Apply to write.

.PARAMETER TenantId
    External tenant ID GUID.

.PARAMETER TenantName
    External tenant subdomain (the part before .ciamlogin.com). Required for Lab
    default redirect URI generation.

.PARAMETER Environment
    Target environment: Lab (default) or Production.

.PARAMETER DisplayName
    App registration display name. Defaults to 'Account Portal for Entra External ID Lab'
    for Lab or 'Account Portal for Entra External ID' for Production.

.PARAMETER RedirectUri
    SPA redirect URI. Defaults to https://auth.<TenantName>.ciamlogin.com:3000 in Lab.
    Required when -Environment Production.

.PARAMETER IncludePasswordChange
    Request Me.UserAuthenticationMethod.ReadWrite instead of the least-privileged
    default Me.UserAuthenticationMethod.Passkey.ReadWrite. Use only when
    features.passwordChange is set to true in src/config/portalConfig.js.

.PARAMETER ReadOnlyProfile
    Request only User.Read (skip User.ReadWrite) when profile editing is disabled.

.PARAMETER ExcludeProfile
    Request neither User.Read nor User.ReadWrite. Use when features.profilePage and
    features.groups are both false in src/config/portalConfig.js.

.PARAMETER ClientId
    Required for updates. Omit only when creating a new SPA.
.PARAMETER RenameOnly
    Change the application display name in place without changing permissions.
.PARAMETER GrantConsent
    Explicitly grant tenant-wide consent on apply.
.PARAMETER IncludeGroups
    Request GroupMember.Read.All for groupMembershipFallback.
.PARAMETER IncludeGraphAuthMethods
    Request authentication method read access.
.PARAMETER IncludeGraphAuthMethodRemoval
    Also request write access for authentication method removal.
.PARAMETER UserFlowName
    Optional user flow display name to link to this app.

.PARAMETER Apply
    Create or update the registration and optionally grant admin consent.

.EXAMPLE
    .\scripts\Register-PortalSpa.ps1 -TenantId 00000000-0000-0000-0000-000000000000 -TenantName passkeytest

.EXAMPLE
    .\scripts\Register-PortalSpa.ps1 -TenantId 00000000-0000-0000-0000-000000000000 -Environment Production -RedirectUri https://auth.login.contoso.com -UserFlowName "CustomerSignIn" -Apply
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [ValidatePattern('^[A-Za-z0-9-]+$')]
    [string]$TenantName,

    [ValidateSet('Lab', 'Production')]
    [string]$Environment = 'Lab',

    [string]$DisplayName,

    [string]$RedirectUri,

    [switch]$IncludePasswordChange,

    [switch]$ReadOnlyProfile,

    [switch]$ExcludeProfile,

    [guid]$ClientId,
    [switch]$RenameOnly,
    [switch]$GrantConsent,
    [switch]$IncludeGroups,

    [switch]$IncludeGraphAuthMethods,
    [switch]$IncludeGraphAuthMethodRemoval,

    [string]$UserFlowName,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$graphAppId = '00000003-0000-0000-c000-000000000000'
$credentialApiAppId = '6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9'

if ($RenameOnly -and (-not $ClientId -or $GrantConsent -or $UserFlowName)) {
    throw 'RenameOnly requires ClientId and cannot modify grants or user flows.'
}
if ($IncludeGraphAuthMethodRemoval -and -not $IncludeGraphAuthMethods) { throw 'Enable method reads before removal.' }
if ($ExcludeProfile -and $IncludeGroups) { throw 'Group membership needs User.Read. Use -ReadOnlyProfile instead of -ExcludeProfile.' }
if (-not $DisplayName) {
    $DisplayName = if ($Environment -eq 'Production') {
        'Account Portal for Entra External ID'
    } else {
        'Account Portal for Entra External ID Lab'
    }
}

if (-not $RedirectUri) {
    if ($Environment -eq 'Production') {
        throw 'RedirectUri is required for -Environment Production (for example https://auth.login.contoso.com).'
    }
    if (-not $TenantName) {
        throw 'Provide -TenantName or an explicit -RedirectUri for -Environment Lab.'
    }
    $RedirectUri = "https://auth.$TenantName.ciamlogin.com:3000"
}

if ($RedirectUri -cnotmatch '^https://[a-z0-9.-]+(:[0-9]+)?$' -or ([uri]$RedirectUri).Authority -cne $RedirectUri.Substring(8)) {
    throw "RedirectUri must be an HTTPS origin with no trailing slash or path: $RedirectUri"
}

function Get-ServicePrincipalByAppId([string]$AppId) {
    $result = Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/servicePrincipals?`$filter=appId eq '$AppId'&`$select=id,appId,displayName,oauth2PermissionScopes"
    if (@($result.value).Count -gt 1 -or $result.'@odata.nextLink') { throw 'Ambiguous service principal lookup.' }
    return @($result.value)[0]
}

function Get-ScopeId($servicePrincipal, [string]$ScopeName) {
    $scope = @($servicePrincipal.oauth2PermissionScopes) | Where-Object { $_.value -eq $ScopeName -and $_.isEnabled } | Select-Object -First 1
    if (-not $scope) {
        throw "Permission $ScopeName was not found on $($servicePrincipal.displayName)."
    }
    return $scope.id
}

function Get-ApplicationByName([string]$Name) {
    $escaped = [uri]::EscapeDataString($Name.Replace("'", "''"))
    $result = Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/applications?`$filter=displayName eq '$escaped'&`$select=id,appId,displayName,spa,requiredResourceAccess"
    $apps = @($result.value)
    if ($apps.Count -gt 1 -or $result.'@odata.nextLink') {
        throw "More than one app registration is named '$Name'. Rename or remove the duplicates first."
    }
    return $apps[0]
}

Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
$scopes = @('Organization.Read.All')
$scopes += if ($Apply) { 'Application.ReadWrite.All' } else { 'Application.Read.All' }
if ($GrantConsent -and $Apply) { $scopes += 'DelegatedPermissionGrant.ReadWrite.All' }
elseif ($ClientId -and -not $RenameOnly) { $scopes += 'Directory.Read.All' }
if ($UserFlowName -and $Apply) { $scopes += 'EventListener.ReadWrite.All' }
# Keep admin tokens in this process only, and drop them when the script ends.
Connect-MgGraph -ContextScope Process -TenantId $TenantId -Scopes $scopes -NoWelcome | Out-Null
try {
    $context = Get-MgContext
    if ($context.TenantId -ne $TenantId.ToString()) {
        throw "Connected tenant $($context.TenantId) does not match $TenantId."
    }

    $organization = Invoke-MgGraphRequest -Method GET -Uri 'https://graph.microsoft.com/v1.0/organization?$select=id,displayName,tenantType'
    $tenant = @($organization.value)[0]
    if ($tenant.id -ne $TenantId.ToString() -or $tenant.tenantType -ne 'CIAM') {
        throw 'Expected an External ID external tenant (tenantType CIAM).'
    }

    if (-not $RenameOnly) {
        $graphSp = Get-ServicePrincipalByAppId $graphAppId
        $credentialSp = Get-ServicePrincipalByAppId $credentialApiAppId
        if (-not $graphSp) {
            throw 'Microsoft Graph service principal was not found in this tenant.'
        }
        if (-not $credentialSp) {
            throw 'Credential management API is not provisioned. Run scripts/Provision-CredentialManagementApi.ps1 -Apply first.'
        }

        $requiredGraphScopes = if ($ExcludeProfile) { @() } elseif ($ReadOnlyProfile) { @('User.Read') } else { @('User.Read', 'User.ReadWrite') }
        $graphScopes = @($requiredGraphScopes)
        if ($IncludeGroups) { $graphScopes += 'GroupMember.Read.All' }
        if ($IncludeGraphAuthMethods) { $graphScopes += 'UserAuthenticationMethod.Read' }
        if ($IncludeGraphAuthMethodRemoval) { $graphScopes += 'UserAuthenticationMethod.ReadWrite' }
        $graphResourceAccess = @(
            foreach ($scopeName in $graphScopes) {
                @{ id = (Get-ScopeId $graphSp $scopeName); type = 'Scope' }
            }
        )
        $credentialScopes = if ($IncludePasswordChange) {
            @('Me.UserAuthenticationMethod.ReadWrite')
        } else {
            @('Me.UserAuthenticationMethod.Passkey.ReadWrite')
        }

        $requiredResourceAccess = @(
            if ($graphResourceAccess) {
                @{
                    resourceAppId = $graphAppId
                    resourceAccess = $graphResourceAccess
                }
            }
            @{
                resourceAppId = $credentialApiAppId
                resourceAccess = @(
                    foreach ($scopeName in $credentialScopes) {
                        @{ id = (Get-ScopeId $credentialSp $scopeName); type = 'Scope' }
                    }
                )
            }
        )
    }

    $select = 'id,appId,displayName,signInAudience,spa,web,publicClient,requiredResourceAccess,optionalClaims'
    $existing = $null
    $clientSp = $null
    if ($ClientId) {
        $lookup = Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/applications?`$filter=appId eq '$ClientId'&`$select=$select"
        $existing = @($lookup.value)[0]
        if ($lookup.'@odata.nextLink' -or @($lookup.value).Count -ne 1 -or $existing.appId -ne $ClientId.ToString() -or
            $existing.signInAudience -ne 'AzureADMyOrg') { throw 'Expected one matching single-tenant application.' }
        $clientSp = Get-ServicePrincipalByAppId $ClientId
        if ($clientSp -and $clientSp.appId -ne $existing.appId) { throw 'Unexpected service principal.' }
        Write-Host "Current name: $($existing.displayName). Client ID: $ClientId"
        Write-Host "Current redirects: $($existing.spa.redirectUris -join ', ')"
        if (@($existing.spa.redirectUris).Count -ne 1 -or $existing.spa.redirectUris[0] -ne $RedirectUri -or
            $existing.web.redirectUris -or $existing.publicClient.redirectUris) {
            throw 'Review unexpected redirects manually before updating this SPA.'
        }
    } else {
        # Names used by earlier versions of this script.
        $suffix = if ($Environment -eq 'Lab') { ' Lab' } else { '' }
        foreach ($name in @($DisplayName, "Entra External ID Account Portal$suffix", "EEID Customer Account Portal$suffix")) {
            $match = Get-ApplicationByName $name
            if ($match) { throw "Found $name ($($match.appId)). Verify ownership and specify -ClientId to update." }
        }
    }

    $changes = @{}
    $plans = @()
    $blocked = $false
    Write-Host "Tenant: $($tenant.displayName) ($TenantId). Target: $DisplayName ($RedirectUri)"
    if ($RenameOnly) {
        if ($existing.displayName -cne $DisplayName) { $changes.displayName = $DisplayName }
    } else {
        $current = @(
            foreach ($resource in $existing.requiredResourceAccess) {
                foreach ($entry in $resource.resourceAccess) { "$($resource.resourceAppId)/$($entry.type)/$($entry.id)" }
            }
        )
        $desired = @(
            foreach ($resource in $requiredResourceAccess) {
                foreach ($entry in $resource.resourceAccess) { "$($resource.resourceAppId)/$($entry.type)/$($entry.id)" }
            }
        )
        $added = @($desired | Where-Object { $_ -notin $current })
        $removed = @($current | Where-Object { $_ -notin $desired })
        Write-Host "Required permissions added: $($added -join ', '). Removed: $($removed -join ', ')"
        if ($removed) { $blocked = $true }
        if ($added) { $changes.requiredResourceAccess = $requiredResourceAccess }
        # Entra needs this claim back at sign-out to end the right session without asking which account.
        $idClaims = @($existing.optionalClaims.idToken | Where-Object { $_ })
        if ('login_hint' -notin @($idClaims | ForEach-Object { $_.name })) {
            Write-Host 'ID token claim added: login_hint'
            $changes.optionalClaims = @{
                idToken = $idClaims + @{ name = 'login_hint' }
                accessToken = @($existing.optionalClaims.accessToken | Where-Object { $_ })
                saml2Token = @($existing.optionalClaims.saml2Token | Where-Object { $_ })
            }
        }
        foreach ($resource in @($graphSp, $credentialSp)) {
            $names = if ($resource.appId -eq $graphAppId) { $graphScopes } else { $credentialScopes }
            $grant = $null
            if ($clientSp) {
                $grants = Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/oauth2PermissionGrants?`$filter=clientId eq '$($clientSp.id)' and resourceId eq '$($resource.id)' and consentType eq 'AllPrincipals'"
                if (@($grants.value).Count -gt 1 -or $grants.'@odata.nextLink') { throw 'Ambiguous grant data.' }
                $grant = @($grants.value)[0]
            }
            $before = @($grant.scope -split ' ' | Where-Object { $_ })
            $add = @($names | Where-Object { $_ -notin $before })
            $remove = @($before | Where-Object { $_ -notin $names })
            Write-Host "$($resource.displayName) consent difference: add [$($add -join ', ')], remove [$($remove -join ', ')]"
            if ($remove) { $blocked = $true }
            if (-not $names) { continue }
            $plans += @{ resourceId = $resource.id; grant = $grant; scope = ($names -join ' '); changed = $add.Count -gt 0 }
        }
    }
    if ($blocked) { throw 'Unmanaged permissions or grants would be removed. Reconcile these manually before applying. See docs/PROFILE-PERMISSIONS.md to retire User.ReadWrite.' }
    if (-not $Apply) { Write-Host "Preview only. Grant consent: $GrantConsent. User flow: $UserFlowName"; return }

    $folder = Join-Path $PSScriptRoot '../.registration-history'
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    $log = Join-Path $folder ([guid]::NewGuid().ToString())
    @{ tenant = "$TenantId"; before = $existing; grants = $plans; changes = $changes; flow = $UserFlowName } |
        ConvertTo-Json -Depth 20 | Set-Content -LiteralPath "$log.json" -Encoding utf8
    function Write-ProgressRecord([string]$Message) {
        Add-Content -LiteralPath "$log.log" -Value $Message
        Write-Host $Message
    }
    Write-ProgressRecord "Snapshot: $log.json"
    if (-not $existing) {
        $changes.displayName = $DisplayName
        $changes.signInAudience = 'AzureADMyOrg'
        $changes.spa = @{ redirectUris = @($RedirectUri) }
        $existing = Invoke-MgGraphRequest -Method POST -Uri 'https://graph.microsoft.com/v1.0/applications' -Body $changes
        Write-ProgressRecord "Created application $($existing.appId)"
    } elseif ($changes.Count) {
        Invoke-MgGraphRequest -Method PATCH -Uri "https://graph.microsoft.com/v1.0/applications/$($existing.id)" -Body $changes | Out-Null
        Write-ProgressRecord "Updated application $($existing.appId)"
    }
    if ($RenameOnly) { return }
    if (-not $clientSp) {
        $clientSp = Invoke-MgGraphRequest -Method POST -Uri 'https://graph.microsoft.com/v1.0/servicePrincipals' -Body @{ appId = $existing.appId }
        Write-ProgressRecord "Created service principal $($clientSp.id)"
    }
    if ($GrantConsent) {
        foreach ($plan in $plans) {
            if (-not $plan.changed) { continue }
            if ($plan.grant) {
                Invoke-MgGraphRequest -Method PATCH -Uri "https://graph.microsoft.com/v1.0/oauth2PermissionGrants/$($plan.grant.id)" -Body @{ scope = $plan.scope } | Out-Null
            } else {
                Invoke-MgGraphRequest -Method POST -Uri 'https://graph.microsoft.com/v1.0/oauth2PermissionGrants' -Body @{
                    clientId = $clientSp.id
                    consentType = 'AllPrincipals'
                    resourceId = $plan.resourceId
                    scope = $plan.scope
                } | Out-Null
            }
            Write-ProgressRecord "Granted $($plan.scope)"
        }
    }

    $envFile = if ($Environment -eq 'Production') { '.env.production' } else { '.env' }
    Write-Host ""
    Write-Host "Client ID: $($existing.appId)"
    Write-Host "Tenant ID: $TenantId"
    Write-Host "Redirect URI: $RedirectUri"
    Write-Host "Put the client ID in $envFile as VITE_CLIENT_ID."

    if ($UserFlowName) {
        $escapedFlow = [uri]::EscapeDataString($UserFlowName.Replace("'", "''"))
        $flows = Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/identity/authenticationEventsFlows?`$filter=displayName eq '$escapedFlow'"
        $flow = @($flows.value)[0]
        if (@($flows.value).Count -ne 1 -or $flows.'@odata.nextLink') {
            throw "User flow '$UserFlowName' was not found."
        }
        $linked = Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/identity/authenticationEventsFlows/$($flow.id)/conditions/applications/includeApplications"
        if ($linked.'@odata.nextLink') { throw 'Review paginated user flow associations before linking.' }
        $alreadyLinked = @($linked.value) | Where-Object { $_.appId -eq $existing.appId }
        if (-not $alreadyLinked) {
            Invoke-MgGraphRequest -Method POST -Uri "https://graph.microsoft.com/v1.0/identity/authenticationEventsFlows/$($flow.id)/conditions/applications/includeApplications" -Body @{
                '@odata.type' = '#microsoft.graph.authenticationConditionApplication'
                appId = $existing.appId
            } | Out-Null
            Write-ProgressRecord "Linked the app to user flow '$UserFlowName'."
        } else {
            Write-Host "App is already linked to user flow '$UserFlowName'."
        }
    }
} finally {
    Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null
}
