<#
.SYNOPSIS
    Print or apply the lab hosts mapping required for passkey RP ID checks.

.DESCRIPTION
    WebAuthn requires the relying-party ID to match the lab hostname.
    For the default lab path, map auth.<tenant>.ciamlogin.com to 127.0.0.1.

.PARAMETER TenantName
    External tenant subdomain, the part before .ciamlogin.com.

.PARAMETER HostName
    Optional explicit hostname. Defaults to auth.<TenantName>.ciamlogin.com.

.PARAMETER Apply
    Write the hosts entry. Requires an elevated PowerShell session.

.EXAMPLE
    .\scripts\Setup-LocalPasskeyHost.ps1 -TenantName passkeytest

.EXAMPLE
    .\scripts\Setup-LocalPasskeyHost.ps1 -TenantName passkeytest -Apply
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9-]+$')]
    [string]$TenantName,

    [string]$HostName,

    [switch]$Apply
)

$ErrorActionPreference = 'Stop'

if (-not $HostName) {
    $HostName = "auth.$TenantName.ciamlogin.com"
}

$entry = "127.0.0.1    $HostName"
$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'

Write-Host "Lab passkey hostname: $HostName"
Write-Host "Hosts entry:"
Write-Host "  $entry"
Write-Host "Set VITE_HOST=$HostName in .env"
Write-Host "Register the SPA redirect URI https://${HostName}:3000"

if (-not $Apply) {
    Write-Host ""
    Write-Host "No changes written. Re-run with -Apply from an elevated PowerShell session to update $hostsPath."
    return
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Applying the hosts entry requires an elevated PowerShell session."
}

$existing = @()
if (Test-Path $hostsPath) {
    $existing = Get-Content -Path $hostsPath
}

$alreadyPresent = $existing | Where-Object { $_ -match "^\s*127\.0\.0\.1\s+$([regex]::Escape($HostName))(\s|$)" }
if ($alreadyPresent) {
    Write-Host "Hosts file already contains the lab mapping."
    return
}

Add-Content -Path $hostsPath -Value "`r`n# eeid-tools-account-portal lab host`r`n$entry"
Write-Host "Added $HostName to $hostsPath"
