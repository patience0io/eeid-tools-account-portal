<#
.SYNOPSIS
    Create the certificate the identity API signs in with when it runs on your computer.

.DESCRIPTION
    For a disposable lab tenant only. Whoever holds this private key can change the sign-in
    details of EVERY user in the tenant it is registered in. In production the key stays in Key
    Vault, and a deployed API refuses to read a certificate file.

    Writes two files to the identity-api folder. Both are ignored by git:
      identity-api-lab.pem   certificate and private key, for the API
      identity-api-lab.cer   public certificate, for Register-IdentityApi.ps1

    Nothing is added to the Windows certificate store, and no tenant is contacted.

.PARAMETER Days
    How long the certificate lasts. 1 to 90 days, 30 by default.
.PARAMETER Force
    Replace an existing lab certificate. Register the new one before you start the API again.

.EXAMPLE
    .\scripts\New-IdentityApiLabCert.ps1
#>
[CmdletBinding()]
param(
    [ValidateRange(1, 90)]
    [int]$Days = 30,

    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$folder = (Resolve-Path (Join-Path $PSScriptRoot '../identity-api')).ProviderPath
$pemPath = Join-Path $folder 'identity-api-lab.pem'
$cerPath = Join-Path $folder 'identity-api-lab.cer'
if (-not $Force -and ((Test-Path -LiteralPath $pemPath) -or (Test-Path -LiteralPath $cerPath))) {
    throw "A lab certificate already exists in $folder. Use -Force to replace it."
}

function ConvertTo-Pem([string]$Label, [byte[]]$Bytes) {
    $text = [Convert]::ToBase64String($Bytes, 'InsertLineBreaks') -replace "`r", ''
    return "-----BEGIN $Label-----`n$text`n-----END $Label-----`n"
}

$windows = $env:OS -eq 'Windows_NT'
$rsa = if ($windows) { New-Object System.Security.Cryptography.RSACng 2048 } else { [System.Security.Cryptography.RSA]::Create(2048) }
try {
    $request = New-Object System.Security.Cryptography.X509Certificates.CertificateRequest -ArgumentList 'CN=identity-api-lab', $rsa,
        ([System.Security.Cryptography.HashAlgorithmName]::SHA256), ([System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $now = [DateTimeOffset]::UtcNow
    $certificate = $request.CreateSelfSigned($now.AddMinutes(-5), $now.AddDays($Days))
    # Windows PowerShell 5.1 has no ExportPkcs8PrivateKey.
    $key = if ($windows) { $rsa.Key.Export([System.Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob) } else { $rsa.ExportPkcs8PrivateKey() }

    # Limit the file to the current user before the key is written to it.
    [IO.File]::WriteAllText($pemPath, '')
    if ($windows) {
        $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        & icacls.exe $pemPath /inheritance:r /grant:r "*${me}:F" | Out-Null
    } else {
        & chmod 600 $pemPath
    }
    if ($LASTEXITCODE -ne 0) { throw "Could not limit access to $pemPath." }
    [IO.File]::WriteAllText($pemPath, (ConvertTo-Pem 'CERTIFICATE' $certificate.RawData) + (ConvertTo-Pem 'PRIVATE KEY' $key))
    [IO.File]::WriteAllBytes($cerPath, $certificate.RawData)
} finally {
    $rsa.Dispose()
}

Write-Host "Private: $pemPath (keep it on this computer)"
Write-Host "Public:  $cerPath (give this one to Register-IdentityApi.ps1)"
Write-Host "Expires: $($certificate.NotAfter.ToString('yyyy-MM-dd'))"
Write-Host 'Use it only with a disposable lab tenant.'
