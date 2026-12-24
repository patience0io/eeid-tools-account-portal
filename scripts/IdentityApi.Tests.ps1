Describe 'Identity API registration (offline Graph stub)' {
    BeforeEach {
        $scriptDir = New-Item -ItemType Directory -Path "$TestDrive/scripts" -Force
        $command = Join-Path $scriptDir 'Register-IdentityApi.ps1'
        # Run a disposable copy, with Graph module loading replaced by a local stub.
        (Get-Content "$PSScriptRoot/Register-IdentityApi.ps1" -Raw).Replace(
            'Import-Module Microsoft.Graph.Authentication -ErrorAction Stop', '') | Set-Content -LiteralPath $command
        $tenantGuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
        $portalGuid = '11111111-2222-3333-4444-555555555555'
        $apiGuid = '99999999-2222-3333-4444-555555555555'
        $graphGuid = '00000003-0000-0000-c000-000000000000'
        $names = 'User.ManageIdentities.All', 'User.ReadUpdate.All', 'User.Read.All', 'UserAuthMethod-Email.ReadWrite.All', 'User.RevokeSessions.All'
        $create = @{ TenantId = $tenantGuid; PortalClientId = $portalGuid; Apply = $true }
        $update = $create + @{ ClientId = $apiGuid }
        $fixture = @{
            tenant = $tenantGuid; portal = $true; exists = $true; disconnects = 0; assignments = @()
            app = @{ id = 'app'; appId = $apiGuid; signInAudience = 'AzureADMyOrg'; identifierUris = @("api://$apiGuid"); keyCredentials = @() }
            writes = [System.Collections.ArrayList]::new()
        }
        function Assert-EqualValue($Actual, $Expected) {
            if ($Actual -ne $Expected) { throw "Expected $Expected, got $Actual" }
        }
        function Get-Failure([scriptblock]$Action) {
            try { & $Action | Out-Null } catch { return $_.Exception.Message }
            return ''
        }
        function New-TestCertificate([switch]$WithKey) {
            $rsa = [System.Security.Cryptography.RSA]::Create(2048)
            $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=test', $rsa,
                [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
            $made = $request.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1), [DateTimeOffset]::Now.AddDays(30))
            $kind = if ($WithKey) { 'Pfx' } else { 'Cert' }
            $file = Join-Path $TestDrive "$([guid]::NewGuid()).cer"
            [IO.File]::WriteAllBytes($file, $made.Export($kind))
            return $file
        }
        function Connect-MgGraph($ContextScope) { $fixture.contextScope = $ContextScope }
        function Disconnect-MgGraph { $fixture.disconnects++ }
        function Get-MgContext { @{ TenantId = $fixture.tenant } }
        function Invoke-MgGraphRequest($Method, $Uri, $Body) {
            if ($Method -ne 'GET') {
                [void]$fixture.writes.Add(@{ method = $Method; uri = $Uri; body = $Body })
                if ($Uri.EndsWith('/applications')) { return @{ id = 'app'; appId = $apiGuid } }
                if ($Uri.EndsWith('/servicePrincipals')) { return @{ id = 'api-sp'; appId = $apiGuid } }
                return
            }
            if ($Uri -match '/organization') { return @{ value = @(@{ id = $tenantGuid; tenantType = 'CIAM' }) } }
            if ($Uri -match '/appRoleAssignments') { return @{ value = $fixture.assignments } }
            if ($Uri -match '/oauth2PermissionGrants') { return @{ value = @() } }
            if ($Uri -match '/applications/app') { return $fixture.app }
            if ($Uri -match '/applications.*appId eq') { return @{ value = @($fixture.app) } }
            if ($Uri -match '/applications.*displayName eq') { return @{ value = @(if ($fixture.nameTaken -and [uri]::UnescapeDataString($Uri) -match $fixture.nameTaken) { $fixture.app }) } }
            if ($Uri -match $graphGuid) {
                $roles = foreach ($name in $names) { @{ id = "id-$name"; value = $name; isEnabled = $true } }
                return @{ value = @(@{ id = 'graph-sp'; appId = $graphGuid; appRoles = $roles }) }
            }
            if ($Uri -match $portalGuid) { return @{ value = @(if ($fixture.portal) { @{ id = 'portal-sp'; appId = $portalGuid } }) } }
            if ($Uri -match $apiGuid) { return @{ value = @(@{ id = 'api-sp'; appId = $apiGuid }) } }
            throw "Unexpected Graph request $Uri"
        }
    }
    It 'previews without writing' {
        $create.Apply = $false
        & $command @create -GrantConsent
        Assert-EqualValue $fixture.writes.Count 0
        Assert-EqualValue $fixture.contextScope 'Process'
        Assert-EqualValue $fixture.disconnects 1
    }
    It 'creates the API with the claims it depends on and grants nothing by default' {
        & $command @create
        $body = $fixture.writes[0].body
        Assert-EqualValue $body.api.requestedAccessTokenVersion 2
        Assert-EqualValue $body.api.oauth2PermissionScopes[0].value 'Identity.Change'
        Assert-EqualValue (($body.optionalClaims.accessToken | ForEach-Object { $_.name }) -join ',') 'auth_time,amr'
        Assert-EqualValue $body.requiredResourceAccess[0].resourceAccess.Count 5
        Assert-EqualValue $body.ContainsKey('keyCredentials') $false
        Assert-EqualValue $fixture.writes[1].body.identifierUris[0] "api://$apiGuid"
        Assert-EqualValue $fixture.writes.Count 3
    }
    It 'grants exactly the documented permissions, and only to the portal' {
        $fixture.assignments = @(@{ resourceId = 'graph-sp'; appRoleId = 'id-User.Read.All' })
        & $command @update -GrantConsent
        $posts = @($fixture.writes | Where-Object { $_.method -eq 'POST' })
        Assert-EqualValue (($posts[0..3] | ForEach-Object { $_.body.appRoleId }) -join ',') 'id-User.ManageIdentities.All,id-User.ReadUpdate.All,id-UserAuthMethod-Email.ReadWrite.All,id-User.RevokeSessions.All'
        Assert-EqualValue $posts.Count 5
        Assert-EqualValue $posts[4].body.clientId 'portal-sp'
        Assert-EqualValue $posts[4].body.scope 'Identity.Change'
    }
    It 'stops when the API holds a permission it does not manage' {
        $fixture.assignments = @(@{ resourceId = 'graph-sp'; appRoleId = 'id-Directory.ReadWrite.All' })
        $failure = Get-Failure { & $command @update -GrantConsent }
        Assert-EqualValue ($failure -like 'The API has permissions*') $true
        Assert-EqualValue $fixture.writes.Count 0
        Assert-EqualValue $fixture.disconnects 1
    }
    It 'adds a public certificate, keeps the current one, and refuses a private key' {
        $old = @{ key = 'b2xk'; endDateTime = (Get-Date).AddDays(5); type = 'AsymmetricX509Cert'; usage = 'Verify' }
        $expired = @{ key = 'ZGVhZA=='; endDateTime = (Get-Date).AddDays(-5) }
        $fixture.app.keyCredentials = @($old, $expired)
        & $command @update -CertificatePath (New-TestCertificate)
        $keys = $fixture.writes[0].body.keyCredentials
        Assert-EqualValue $keys.Count 2
        Assert-EqualValue $keys[0].key 'b2xk'
        $failure = Get-Failure { & $command @update -CertificatePath (New-TestCertificate -WithKey) }
        Assert-EqualValue ($failure -like '*private key*') $true
        Assert-EqualValue $fixture.writes.Count 1
    }
    It 'creates a lab certificate the API can sign with, and registers only its public half' {
        $api = New-Item -ItemType Directory -Path "$TestDrive/identity-api" -Force
        $script = Join-Path $scriptDir 'New-IdentityApiLabCert.ps1'
        Copy-Item "$PSScriptRoot/New-IdentityApiLabCert.ps1" $script -Force
        & $script -Days 2
        Assert-EqualValue ((Get-Failure { & $script }) -like 'A lab certificate already exists*') $true
        $pem = Join-Path $api 'identity-api-lab.pem'
        $cer = Join-Path $api 'identity-api-lab.cer'
        $public = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList $cer
        Assert-EqualValue $public.HasPrivateKey $false
        Assert-EqualValue ($public.NotAfter -lt (Get-Date).AddDays(3)) $true

        # The API's own loader reads the file, and its signature verifies with the public certificate.
        $check = Join-Path $TestDrive 'check.mjs'
        @'
import { X509Certificate, constants, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { localKey } = await import(pathToFileURL(process.argv[2]));
const { sign } = await localKey(process.argv[3])();
const key = new X509Certificate(readFileSync(process.argv[4])).publicKey;
console.log(verify('sha256', Buffer.from('x'), { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, await sign('x')));
'@ | Set-Content -LiteralPath $check
        $module = (Resolve-Path "$PSScriptRoot/../identity-api/src/keys.js").ProviderPath
        Assert-EqualValue (& node $check $module $pem $cer) 'true'

        & $command @create -CertificatePath $cer
        Assert-EqualValue $fixture.writes[0].body.keyCredentials[0].displayName 'CN=identity-api-lab'
        Assert-EqualValue ((Get-Failure { & $command @create -CertificatePath $pem }) -like 'That file contains a private key*') $true
    }
    It 'refuses the wrong tenant, a missing portal, a name match, and the portal''s own ID' {
        $fixture.tenant = 'other'
        Assert-EqualValue ((Get-Failure { & $command @create }) -like 'Connected tenant*') $true
        $fixture.tenant = $tenantGuid
        $fixture.portal = $false
        Assert-EqualValue ((Get-Failure { & $command @create }) -like 'The portal app was not found*') $true
        $fixture.portal = $true
        foreach ($name in 'Account Portal for Entra External ID Identity API', 'Entra External ID Account Portal Identity API') {
            $fixture.nameTaken = $name
            Assert-EqualValue ((Get-Failure { & $command @create }) -like "Found $name *") $true
        }
        $same = $create + @{ ClientId = $portalGuid }
        Assert-EqualValue ((Get-Failure { & $command @same }) -like 'The API needs its own*') $true
        Assert-EqualValue $fixture.writes.Count 0
    }
}
