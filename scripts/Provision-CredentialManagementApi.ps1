<#
.SYNOPSIS
    Provision the External ID credential management API service principal.

.DESCRIPTION
    Creates the Microsoft-published credential management API service principal
    (app ID 6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9) in the external tenant if it
    is missing. Preview by default. Use -Apply to create it.

.PARAMETER TenantId
    External tenant ID GUID.

.PARAMETER Apply
    Create the service principal when it is missing.

.EXAMPLE
    .\scripts\Provision-CredentialManagementApi.ps1 -TenantId 00000000-0000-0000-0000-000000000000

.EXAMPLE
    .\scripts\Provision-CredentialManagementApi.ps1 -TenantId 00000000-0000-0000-0000-000000000000 -Apply
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$credentialApiAppId = '6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9'

Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
# Keep admin tokens in this process only, and drop them when the script ends.
Connect-MgGraph -ContextScope Process -TenantId $TenantId -Scopes @(
    'Organization.Read.All',
    'Application.ReadWrite.All'
) -NoWelcome | Out-Null
try {
    $context = Get-MgContext
    if ($context.TenantId -ne $TenantId.ToString()) {
        throw "Connected tenant $($context.TenantId) does not match $TenantId."
    }

    $organization = Invoke-MgGraphRequest -Method GET -Uri 'https://graph.microsoft.com/v1.0/organization?$select=id,displayName,tenantType'
    $tenant = @($organization.value)[0]
    if (-not $tenant -or $tenant.tenantType -ne 'CIAM') {
        throw 'Expected an External ID external tenant (tenantType CIAM).'
    }

    Write-Host "Tenant: $($tenant.displayName) ($($tenant.id))"

    $existing = Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/servicePrincipals?`$filter=appId eq '$credentialApiAppId'&`$select=id,appId,displayName"
    $servicePrincipal = @($existing.value)[0]

    if ($servicePrincipal) {
        Write-Host "Credential management API is already provisioned."
        Write-Host "Display name: $($servicePrincipal.displayName)"
        Write-Host "Service principal ID: $($servicePrincipal.id)"
        return
    }

    Write-Host "Credential management API service principal is missing."
    if (-not $Apply) {
        Write-Host "No changes written. Re-run with -Apply to create appId $credentialApiAppId."
        return
    }

    $created = Invoke-MgGraphRequest -Method POST -Uri 'https://graph.microsoft.com/v1.0/servicePrincipals' -Body @{
        appId = $credentialApiAppId
    }
    Write-Host "Created credential management API service principal."
    Write-Host "Display name: $($created.displayName)"
    Write-Host "Service principal ID: $($created.id)"
} finally {
    Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null
}
