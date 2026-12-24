<#
.SYNOPSIS
    Create the local HTTPS certificate used by the Vite lab server.

.DESCRIPTION
    Passkey registration requires HTTPS. This script finds OpenSSL, creates a
    certificate for the lab hostname, exports auth-cert.pfx, and writes
    auth-cert.pem / auth-key.pem. Certificate files are gitignored.

.PARAMETER HostName
    Lab hostname, for example auth.passkeytest.ciamlogin.com.

.PARAMETER PfxPassword
    Password used only to export the local PFX. Not stored in git.

.PARAMETER TrustCertificate
    Import the certificate into the trusted root store so the browser accepts it.

.PARAMETER StoreScope
    Certificate store scope: CurrentUser (default, no elevation required) or
    LocalMachine (machine-wide, requires elevation).

.EXAMPLE
    .\scripts\New-LocalPasskeyCert.ps1 -HostName auth.passkeytest.ciamlogin.com -PfxPassword 'local-lab-only' -TrustCertificate
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$HostName,

    [Parameter(Mandatory = $true)]
    [string]$PfxPassword,

    [switch]$TrustCertificate,

    [ValidateSet('CurrentUser', 'LocalMachine')]
    [string]$StoreScope = 'CurrentUser'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$pfxPath = Join-Path $repoRoot 'auth-cert.pfx'
$certPemPath = Join-Path $repoRoot 'auth-cert.pem'
$keyPemPath = Join-Path $repoRoot 'auth-key.pem'

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Find-OpenSsl {
    $command = Get-Command openssl -ErrorAction SilentlyContinue
    if ($command -and $command.Source) {
        return $command.Source
    }

    $programFiles = ${env:ProgramFiles}
    $programFilesX86 = ${env:ProgramFiles(x86)}
    $localAppData = $env:LOCALAPPDATA
    $candidates = @(
        (Join-Path $programFiles 'Git\usr\bin\openssl.exe'),
        (Join-Path $programFiles 'Git\mingw64\bin\openssl.exe'),
        (Join-Path $programFilesX86 'Git\usr\bin\openssl.exe'),
        (Join-Path $programFilesX86 'Git\mingw64\bin\openssl.exe'),
        (Join-Path $localAppData 'Programs\Git\usr\bin\openssl.exe'),
        (Join-Path $programFiles 'OpenSSL-Win64\bin\openssl.exe'),
        (Join-Path $programFiles 'OpenSSL\bin\openssl.exe'),
        (Join-Path $programFilesX86 'OpenSSL-Win32\bin\openssl.exe'),
        'C:\OpenSSL-Win64\bin\openssl.exe',
        'C:\OpenSSL-Win32\bin\openssl.exe'
    ) | Where-Object { $_ -and $_.Trim() }

    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate) {
            return $candidate
        }
    }

    return $null
}

if ($StoreScope -eq 'LocalMachine' -and -not (Test-IsAdministrator)) {
    throw 'Using -StoreScope LocalMachine requires an elevated PowerShell session. Omit -StoreScope to use CurrentUser instead.'
}

$openssl = Find-OpenSsl
if (-not $openssl) {
    throw @"
OpenSSL was not found on PATH or in common Git / OpenSSL install folders.
Install Git for Windows or OpenSSL, then re-run this script.
Checked PATH, Program Files\Git, and common OpenSSL directories.
"@
}

Write-Host "Using OpenSSL: $openssl"
& $openssl version
if ($LASTEXITCODE -ne 0) {
    throw "OpenSSL was found at $openssl but failed to run."
}

$securePassword = ConvertTo-SecureString -String $PfxPassword -Force -AsPlainText

Write-Host "Creating certificate for $HostName in Cert:\$StoreScope\My"
$cert = New-SelfSignedCertificate `
    -DnsName $HostName `
    -CertStoreLocation "Cert:\$StoreScope\My" `
    -NotAfter (Get-Date).AddYears(1) `
    -FriendlyName "eeid-passkey-$HostName" `
    -KeyExportPolicy Exportable

Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $securePassword | Out-Null
Write-Host "Wrote $pfxPath"

$previousPass = $env:EEID_PFX_PASSWORD
try {
    $env:EEID_PFX_PASSWORD = $PfxPassword
    & $openssl pkcs12 -in $pfxPath -out $certPemPath -clcerts -nokeys -passin 'env:EEID_PFX_PASSWORD'
    if ($LASTEXITCODE -ne 0) { throw "OpenSSL failed to export auth-cert.pem" }
    & $openssl pkcs12 -in $pfxPath -out $keyPemPath -nocerts -nodes -passin 'env:EEID_PFX_PASSWORD'
    if ($LASTEXITCODE -ne 0) { throw "OpenSSL failed to export auth-key.pem" }
} finally {
    if ($null -eq $previousPass) {
        Remove-Item Env:EEID_PFX_PASSWORD -ErrorAction SilentlyContinue
    } else {
        $env:EEID_PFX_PASSWORD = $previousPass
    }
}

Write-Host "Wrote $certPemPath"
Write-Host "Wrote $keyPemPath"

if ($TrustCertificate) {
    Import-PfxCertificate -FilePath $pfxPath -CertStoreLocation "Cert:\$StoreScope\Root" -Password $securePassword | Out-Null
    Write-Host "Imported the lab certificate into $StoreScope\Root"
}

Write-Host "Keep auth-cert.pem, auth-key.pem, and auth-cert.pfx out of git."
