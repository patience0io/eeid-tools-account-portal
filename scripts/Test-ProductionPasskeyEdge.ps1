<#
.SYNOPSIS
    Probe the production custom domain, OIDC discovery, credential-API CORS,
    and SPA security headers.

.PARAMETER CustomDomain
    Verified custom URL hostname, for example login.contoso.com.

.PARAMETER TenantId
    External tenant ID GUID.

.PARAMETER SpaOrigin
    Exact SPA origin, for example https://auth.login.contoso.com.

.PARAMETER ExpectedFrontDoorHost
    Optional Front Door endpoint hostname that the custom domain CNAME should target.

.PARAMETER IncludePasswordChange
    Also verify PUT preflight on the credential API (when features.passwordChange is true).

.PARAMETER IdentityApiOrigin
    Optional. The IDENTITY_API_ORIGIN output, to check the identity API's Front Door and WAF.

.PARAMETER IdentityApiDirectHost
    Optional. The IDENTITY_API_DIRECT_HOST output, to confirm direct access is refused.

.PARAMETER RequireWaf
    Fail unless the WAF on the sign-in domain is blocking, not only logging.

.PARAMETER SkipSpaHeaderCheck
    Skip probing security headers on SpaOrigin (useful before the SPA is deployed).
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$CustomDomain,

    [Parameter(Mandatory = $true)]
    [guid]$TenantId,

    [Parameter(Mandatory = $true)]
    [string]$SpaOrigin,

    [string]$ExpectedFrontDoorHost,

    [switch]$IncludePasswordChange,

    [string]$IdentityApiOrigin,

    [string]$IdentityApiDirectHost,

    [switch]$RequireWaf,

    [switch]$SkipSpaHeaderCheck
)

$ErrorActionPreference = 'Stop'
$failures = @()

function Add-Failure([string]$Message) {
    $script:failures += $Message
    Write-Host "FAIL  $Message" -ForegroundColor Red
}

function Add-Pass([string]$Message) {
    Write-Host "PASS  $Message" -ForegroundColor Green
}

function Get-HeaderValue($Headers, [string]$Name) {
    if (-not $Headers) {
        return ''
    }
    foreach ($key in $Headers.Keys) {
        if ($key -ieq $Name) {
            return (@($Headers[$key]) -join ', ').Trim()
        }
    }
    return ''
}

Write-Host "Checking DNS for $CustomDomain"
try {
    $cname = Resolve-DnsName -Name $CustomDomain -Type CNAME -ErrorAction Stop
    $target = ($cname | Where-Object { $_.Type -eq 'CNAME' } | Select-Object -First 1).NameHost
    if (-not $target) {
        Add-Failure "No CNAME record returned for $CustomDomain"
    } else {
        Add-Pass "CNAME $CustomDomain -> $target"
        if ($ExpectedFrontDoorHost -and ($target.TrimEnd('.') -ne $ExpectedFrontDoorHost.TrimEnd('.'))) {
            Add-Failure "CNAME target $target does not match expected Front Door host $ExpectedFrontDoorHost"
        }
    }
} catch {
    Add-Failure "DNS lookup failed for ${CustomDomain}: $($_.Exception.Message)"
}

$oidcUrl = "https://$CustomDomain/$TenantId/v2.0/.well-known/openid-configuration"
Write-Host "Checking OIDC discovery $oidcUrl"
try {
    $oidc = Invoke-WebRequest -Uri $oidcUrl -UseBasicParsing
    $doc = $oidc.Content | ConvertFrom-Json
    if ($oidc.StatusCode -eq 200 -and $doc.issuer -and $doc.authorization_endpoint) {
        Add-Pass "OIDC discovery returned HTTP 200 (issuer $($doc.issuer))"
    } else {
        Add-Failure "OIDC discovery returned HTTP $($oidc.StatusCode) without valid OpenID metadata"
    }
} catch {
    Add-Failure "OIDC discovery failed: $($_.Exception.Message)"
}

$apiUrl = "https://$CustomDomain/$TenantId/api/v1.0/me/methods"
Write-Host "Checking credential-API CORS preflight $apiUrl"

function Invoke-Preflight([string]$Origin, [string]$Method = 'GET') {
    $headers = @{
        Origin = $Origin
        'Access-Control-Request-Method' = $Method
        'Access-Control-Request-Headers' = 'authorization,accept,content-type'
    }
    return Invoke-WebRequest -Uri $apiUrl -Method OPTIONS -Headers $headers -UseBasicParsing
}

$methodsToCheck = @('GET', 'POST', 'DELETE')
if ($IncludePasswordChange) {
    $methodsToCheck += 'PUT'
}

foreach ($method in $methodsToCheck) {
    try {
        $allowed = Invoke-Preflight -Origin $SpaOrigin -Method $method
        $allowOrigin = Get-HeaderValue $allowed.Headers 'Access-Control-Allow-Origin'
        $allowMethods = Get-HeaderValue $allowed.Headers 'Access-Control-Allow-Methods'
        $allowCredentials = Get-HeaderValue $allowed.Headers 'Access-Control-Allow-Credentials'
        $cacheControl = Get-HeaderValue $allowed.Headers 'Cache-Control'
        $vary = Get-HeaderValue $allowed.Headers 'Vary'

        if ($allowOrigin -eq $SpaOrigin) {
            Add-Pass "Preflight ($method) returned Access-Control-Allow-Origin $allowOrigin"
        } else {
            Add-Failure "Preflight ($method) returned Access-Control-Allow-Origin '$allowOrigin'"
        }
        if ($allowMethods -match "\b$method\b") {
            Add-Pass "Preflight ($method) allows method $method ($allowMethods)"
        } else {
            Add-Failure "Preflight ($method) Access-Control-Allow-Methods '$allowMethods' does not include $method"
        }
        if ($allowCredentials -ieq 'true') {
            Add-Failure "CORS must not enable Access-Control-Allow-Credentials"
        }
        if ($cacheControl -notmatch 'no-store') {
            Add-Failure "Preflight ($method) missing Cache-Control: no-store (got '$cacheControl')"
        }
        if ($vary -notmatch '(?i)\borigin\b') {
            Add-Failure "Preflight ($method) missing Vary: Origin (got '$vary')"
        }
    } catch {
        Add-Failure "Approved-origin preflight ($method) failed: $($_.Exception.Message)"
    }
}

try {
    $denied = Invoke-Preflight -Origin 'https://evil.example' -Method 'GET'
    $deniedAllow = Get-HeaderValue $denied.Headers 'Access-Control-Allow-Origin'
    if ([string]::IsNullOrWhiteSpace($deniedAllow)) {
        Add-Pass "Unapproved origin received no Access-Control-Allow-Origin"
    } elseif ($deniedAllow -eq $SpaOrigin) {
        Add-Pass "Unapproved origin did not receive its own allow-origin value"
    } else {
        Add-Failure "Unapproved origin received Access-Control-Allow-Origin '$deniedAllow'"
    }
} catch {
    Add-Pass "Unapproved-origin preflight was rejected by the edge"
}

if (-not $SkipSpaHeaderCheck) {
    Write-Host "Checking SPA security headers on $SpaOrigin"
    try {
        $spa = Invoke-WebRequest -Uri $SpaOrigin -UseBasicParsing
        $csp = Get-HeaderValue $spa.Headers 'Content-Security-Policy'
        $hsts = Get-HeaderValue $spa.Headers 'Strict-Transport-Security'
        $nosniff = Get-HeaderValue $spa.Headers 'X-Content-Type-Options'
        $frameOptions = Get-HeaderValue $spa.Headers 'X-Frame-Options'
        $permissions = Get-HeaderValue $spa.Headers 'Permissions-Policy'

        if ($csp -and $csp -notmatch '__AUTH_ORIGIN__' -and $csp -match [regex]::Escape($CustomDomain)) {
            Add-Pass "SPA Content-Security-Policy locks connect-src/frame-src to $CustomDomain"
        } else {
            Add-Failure "SPA Content-Security-Policy is missing or does not reference $CustomDomain ('$csp')"
        }
        if ($hsts -match 'max-age=') {
            Add-Pass "SPA Strict-Transport-Security present"
        } else {
            Add-Failure "SPA missing Strict-Transport-Security header"
        }
        if ($nosniff -ieq 'nosniff') {
            Add-Pass "SPA X-Content-Type-Options is nosniff"
        } else {
            Add-Failure "SPA missing X-Content-Type-Options: nosniff (got '$nosniff')"
        }
        if ($frameOptions -ieq 'SAMEORIGIN') {
            Add-Pass "SPA X-Frame-Options is SAMEORIGIN (required for MSAL silent iframe)"
        } else {
            Add-Failure "SPA X-Frame-Options should be SAMEORIGIN (got '$frameOptions')"
        }
        if ($permissions -match 'publickey-credentials-create=\(self\)') {
            Add-Pass "SPA Permissions-Policy enables WebAuthn for self"
        } else {
            Add-Failure "SPA Permissions-Policy missing publickey-credentials-create=(self) (got '$permissions')"
        }
    } catch {
        Add-Failure "SPA header check failed for ${SpaOrigin}: $($_.Exception.Message)"
    }
}

if (-not $SkipSpaHeaderCheck) {
    # A missing file that returns index.html could be cached as a script for a year.
    $missingUrl = "$SpaOrigin/assets/missing-$([guid]::NewGuid()).js"
    try {
        $missing = Invoke-WebRequest -Uri $missingUrl -UseBasicParsing
        Add-Failure "Missing asset returned HTTP $($missing.StatusCode) instead of 404"
    } catch {
        $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
        if ($status -eq 404) {
            Add-Pass 'Missing asset returned HTTP 404'
        } else {
            Add-Failure "Missing asset check failed: $($_.Exception.Message)"
        }
    }
}

function Get-Status([string]$Uri, [string]$Method = 'GET', $Headers = @{}) {
    try {
        return [int](Invoke-WebRequest -Uri $Uri -Method $Method -Headers $Headers -UseBasicParsing).StatusCode
    } catch {
        if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
        return 0
    }
}

if ($IdentityApiOrigin) {
    $identityUrl = "$($IdentityApiOrigin.TrimEnd('/'))/api/identity"
    Write-Host "Checking identity API $identityUrl"
    $preflight = @{ 'Access-Control-Request-Method' = 'POST'; 'Access-Control-Request-Headers' = 'authorization,content-type' }
    try {
        $allowed = Invoke-WebRequest -Uri "$identityUrl/email" -Method OPTIONS -Headers ($preflight + @{ Origin = $SpaOrigin }) -UseBasicParsing
        $allowOrigin = Get-HeaderValue $allowed.Headers 'Access-Control-Allow-Origin'
        if ($allowOrigin -eq $SpaOrigin) { Add-Pass 'Identity API allows the portal origin' }
        else { Add-Failure "Identity API returned Access-Control-Allow-Origin '$allowOrigin'" }
    } catch {
        Add-Failure "Identity API preflight failed: $($_.Exception.Message)"
    }
    # A token-shaped value passes the WAF, so 401 proves the request reached the API and was refused there.
    $junk = @{ Authorization = 'Bearer eyJub3QiOiJyZWFsIn0.e30.x' }
    foreach ($case in @(
            @{ name = 'an invalid token'; uri = $identityUrl; method = 'GET'; headers = $junk; expected = @(401) },
            @{ name = 'no token'; uri = $identityUrl; method = 'GET'; headers = @{}; expected = @(403) },
            @{ name = 'an unknown path'; uri = "$identityUrl/other"; method = 'GET'; headers = $junk; expected = @(403) },
            @{ name = 'an unexpected method'; uri = $identityUrl; method = 'DELETE'; headers = $junk; expected = @(403) })) {
        $status = Get-Status $case.uri $case.method $case.headers
        if ($status -in $case.expected) { Add-Pass "Identity API refused $($case.name) (HTTP $status)" }
        else { Add-Failure "Identity API returned HTTP $status for $($case.name), expected $($case.expected -join ' or ')" }
    }
}
if ($IdentityApiDirectHost) {
    $status = Get-Status "https://$IdentityApiDirectHost/api/identity"
    if ($status -eq 403) { Add-Pass 'Direct access to the identity API is refused (HTTP 403)' }
    elseif ($status -eq 0) { Add-Failure "Could not reach $IdentityApiDirectHost, so direct access was not checked" }
    else { Add-Failure "Direct access to the identity API returned HTTP $status, expected 403. The WAF can be bypassed" }
}

# The API also accepts a verified domain in place of the tenant ID, and the portal never sends PATCH.
# A WAF in Prevention mode answers both with 403. Without -RequireWaf, only report the result.
foreach ($case in @(
        @{ name = 'another tenant path'; uri = "https://$CustomDomain/organizations/api/v1.0/me/methods"; method = 'GET' },
        @{ name = 'an unexpected method'; uri = $apiUrl; method = 'PATCH' })) {
    $status = Get-Status $case.uri $case.method
    if (-not $RequireWaf) { Write-Host "INFO  The sign-in domain returned HTTP $status for $($case.name) (expect 403 with the WAF in Prevention mode)" }
    elseif ($status -eq 403) { Add-Pass "WAF blocked $($case.name) (HTTP 403)" }
    else { Add-Failure "WAF did not block $($case.name) (HTTP $status, expected 403). Check that enableWaf is true and wafMode is Prevention" }
}

if ($failures.Count -gt 0) {
    Write-Host ""
    Write-Host "$($failures.Count) production edge check(s) failed."
    exit 1
}

Write-Host ""
Write-Host "Production edge checks passed. Next, try the portal as a customer, as described in your deployment guide."
