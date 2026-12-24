<#
.SYNOPSIS
Checks source for secrets and for files that should not be published.

.DESCRIPTION
CI runs this on every push and pull request. It only reads files: it changes nothing and contacts nothing.

In a git working tree it checks the tracked files that a source snapshot would contain, leaving out those
marked export-ignore in .gitattributes. In any other folder it checks every file.

It reports:
- private keys, cloud and GitHub tokens, and credentials written into source
- key, certificate store, credential, and binary files
- editor, assistant, and build output folders
- email addresses outside the reserved and Microsoft example domains
- tenant names and IDs that are not placeholders or published by Microsoft
- Windows profile paths other than C:\Users\Public
- files larger than -MaxFileSizeMB
- any text matching -ForbiddenPattern

Exit code 0 means nothing was found. Exit code 1 means at least one finding, each printed as path:line: reason.

.EXAMPLE
.\.github\scripts\Test-PublicContent.ps1 -Path .
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string] $Path,

    # Extra regular expressions that must not appear in any text file, such as private names.
    [string[]] $ForbiddenPattern = @(),

    # Addresses allowed besides the reserved and example domains.
    [string[]] $AllowedEmail = @('opensource@patience0.io'),

    [int] $MaxFileSizeMB = 5
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$root = (Resolve-Path -LiteralPath $Path).ProviderPath.TrimEnd('\', '/')

# Tracked files when $root is the top of a git working tree; every file otherwise.
$files = $null
$top = $null
try { $top = (& git -C $root rev-parse --show-toplevel 2>$null) } catch { $top = $null }
if ($LASTEXITCODE -eq 0 -and $top -and ((Resolve-Path -LiteralPath $top).ProviderPath.TrimEnd('\', '/') -eq $root)) {
    # The attr pathspec leaves out files marked export-ignore, as git archive does.
    $files = @(& git -C $root ls-files -- ':(attr:!export-ignore)' | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $root $_) -PathType Leaf) })
}
else {
    $files = @(Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($root.Length + 1) })
}
$global:LASTEXITCODE = 0

$pathRules = @(
    @{ Pattern = '(^|/)(_genAI|\.cursor|\.claude|\.vs|\.idea|\.registration-history|\.conversion-history|node_modules|build|maintainer|Claude outputs)/'; Reason = 'private, assistant, or build output folder' },
    @{ Pattern = '(^|/)\.git/'; Reason = 'git metadata' },
    @{ Pattern = '(^|/)(CLAUDE|AGENTS|GEMINI|COPILOT)\.md$|(^|/)\.(cursorrules|windsurfrules|aider[^/]*)$'; Reason = 'assistant instructions file' },
    @{ Pattern = '\.(pfx|p12|pem|key|snk|pvk|jks|keystore|kdbx|ppk|publishsettings)$|(^|/)\.env(?![^/]*\.example$)(\.[^/]*)?$|(^|/)local\.settings\.json$|(^|/)id_(rsa|dsa|ecdsa|ed25519)$'; Reason = 'key or credential file' },
    @{ Pattern = '\.(zip|7z|rar|exe|dll|pdb|msi|nupkg|cab)$'; Reason = 'binary or build output' },
    @{ Pattern = '\.(log|tmp|bak|orig|rej|swp)$|(^|/)(Thumbs\.db|\.DS_Store)$'; Reason = 'leftover file' }
)

$contentRules = @(
    @{ Pattern = '-----BEGIN ((RSA|EC|DSA|OPENSSH|ENCRYPTED|PGP) )?PRIVATE KEY'; Reason = 'private key' },
    @{ Pattern = '\bAKIA[0-9A-Z]{16}\b'; Reason = 'AWS access key' },
    @{ Pattern = '\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}'; Reason = 'GitHub token' },
    @{ Pattern = '\bxox[abprs]-[A-Za-z0-9-]{10,}'; Reason = 'Slack token' },
    @{ Pattern = '(?i)AccountKey=[A-Za-z0-9+/=]{20,}|SharedAccessKey=[A-Za-z0-9+/=]{20,}'; Reason = 'Azure key' },
    @{ Pattern = '\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'; Reason = 'JSON web token' },
    @{ Pattern = '(?i)\b(password|passwd|pwd|secret|client_secret|api[_-]?key|access[_-]?token)\b\s*[:=]\s*[''"][^''"\s$]{8,}[''"]'; Reason = 'credential written in source' },
    @{ Pattern = '(?i)\b[a-z]:\\{1,2}users\\{1,2}(?!(public|default)\b|<|\$|%)[a-z0-9._-]+'; Reason = 'Windows profile path' }
)
foreach ($pattern in $ForbiddenPattern) { $contentRules += @{ Pattern = $pattern; Reason = 'forbidden text: ' + $pattern } }

$emailPattern = '(?i)\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b'
$reservedDomain = '(?i)@([a-z0-9-]+\.)*(local|test|example|invalid|localhost|lab|corp)$|(?i)@([a-z0-9-]+\.)*(example\.(com|org|net)|(contoso|fabrikam)(\.onmicrosoft)?\.com)$'

# Example tenants used in the guides and tests.
$tenantPattern = '(?i)\b([a-z0-9-]+)\.(onmicrosoft|ciamlogin)\.com\b'
$exampleTenant = '^(contoso|fabrikam|example|lab|passkeytest|TenantName)$'

# Placeholder IDs, and IDs that Microsoft publishes.
$guidPattern = '(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b'
$placeholderGuid = '-(0000-0000-0000|1111-2222-3333|2222-3333-4444|bbbb-cccc-dddd)-'
$publishedGuid = @(
    '00000003-0000-0000-c000-000000000000' # Microsoft Graph
    '6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9' # Credential management API
    '3ddfcfc8-9383-446f-83cc-3ab9be4be18f' # Email authentication method
    'b7e6dc6d-f1e8-4753-8033-0f276bb0955b' # Storage Blob Data Owner
    '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3' # Storage Table Data Contributor
    '12338af0-0e69-4776-bea7-57ae8d297424' # Key Vault Crypto User
    'db79e9a7-68ee-4b58-9aeb-b90e7c24fcba' # Key Vault Certificate User
    '3913510d-42f4-4e42-8a64-420c390055eb' # Monitoring Metrics Publisher
)
$allowed = @{}
foreach ($address in $AllowedEmail) { $allowed[$address.ToLowerInvariant()] = $true }

$findings = New-Object System.Collections.Generic.List[string]
$maxBytes = [int64]$MaxFileSizeMB * 1MB

foreach ($relative in $files) {
    $unix = $relative -replace '\\', '/'
    $full = Join-Path $root $relative

    foreach ($rule in $pathRules) {
        if ($unix -match $rule.Pattern) { $findings.Add("${unix}: $($rule.Reason)") }
    }

    $item = Get-Item -LiteralPath $full -Force
    if ($item.Length -gt $maxBytes) {
        $findings.Add("${unix}: larger than $MaxFileSizeMB MB")
        continue
    }

    $bytes = [System.IO.File]::ReadAllBytes($full)
    $probe = [Math]::Min($bytes.Length, 8000)
    if ($probe -gt 0 -and ([Array]::IndexOf($bytes, [byte]0, 0, $probe) -ge 0)) { continue }

    $text = [System.Text.Encoding]::UTF8.GetString($bytes)
    $lines = $text -split "`n"
    for ($i = 0; $i -lt $lines.Length; $i++) {
        $line = $lines[$i]
        foreach ($rule in $contentRules) {
            if ($line -match $rule.Pattern) { $findings.Add("${unix}:$($i + 1): $($rule.Reason)") }
        }
        foreach ($match in [regex]::Matches($line, $emailPattern)) {
            $address = $match.Value.ToLowerInvariant()
            if (-not $allowed.ContainsKey($address) -and $address -notmatch $reservedDomain) {
                $findings.Add("${unix}:$($i + 1): email address $($match.Value)")
            }
        }
        foreach ($match in [regex]::Matches($line, $tenantPattern)) {
            if ($match.Groups[1].Value -notmatch $exampleTenant) { $findings.Add("${unix}:$($i + 1): tenant name $($match.Value)") }
        }
        foreach ($match in [regex]::Matches($line, $guidPattern)) {
            $id = $match.Value.ToLowerInvariant()
            if ($id -notmatch $placeholderGuid -and $publishedGuid -notcontains $id) { $findings.Add("${unix}:$($i + 1): unknown ID $id") }
        }
    }
}

if ($findings.Count -gt 0) {
    $findings | ForEach-Object { Write-Output $_ }
    Write-Output "Content check: $($findings.Count) finding(s) in $($files.Count) files."
    exit 1
}

Write-Output "Content check: $($files.Count) files, nothing found."
exit 0
