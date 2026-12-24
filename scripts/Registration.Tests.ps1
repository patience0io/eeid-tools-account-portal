Describe 'Portal registration (offline Graph stub)' {
    BeforeEach {
        $scriptDir = New-Item -ItemType Directory -Path "$TestDrive/scripts" -Force
        $command = Join-Path $scriptDir 'Register-PortalSpa.ps1'
        # Run a disposable copy, with Graph module loading replaced by a local stub.
        $source = Get-Content "$PSScriptRoot/Register-PortalSpa.ps1" -Raw
        $source.Replace('Import-Module Microsoft.Graph.Authentication -ErrorAction Stop', '') |
            Set-Content -LiteralPath $command
        $tenantGuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
        $clientGuid = '11111111-2222-3333-4444-555555555555'
        $params = @{ TenantId = $tenantGuid; ClientId = $clientGuid; TenantName = 'example'; Apply = $true }
        $fixture = @{
            tenant = $tenantGuid
            app = @{
                id = 'app'; appId = $clientGuid; displayName = 'Old'; signInAudience = 'AzureADMyOrg'
                spa = @{ redirectUris = @('https://auth.example.ciamlogin.com:3000') }
                requiredResourceAccess = @()
            }
            grants = @{}
            disconnects = 0
            writes = [System.Collections.ArrayList]::new()
        }
        function Assert-EqualValue($Actual, $Expected) {
            if ($Actual -ne $Expected) { throw "Expected $Expected, got $Actual" }
        }
        function Connect-MgGraph($ContextScope) { $fixture.contextScope = $ContextScope }
        function Disconnect-MgGraph { $fixture.disconnects++ }
        function Get-MgContext { @{ TenantId = $fixture.tenant } }
        function Invoke-MgGraphRequest($Method, $Uri, $Body) {
            if ($Method -ne 'GET') {
                [void]$fixture.writes.Add($Body)
                if ($Uri.EndsWith('/applications')) { return $fixture.app }
                if ($Uri.EndsWith('/servicePrincipals')) { return @{ id = 'principal'; appId = $clientGuid } }
                if ($Body.requiredResourceAccess) { $fixture.app.requiredResourceAccess = $Body.requiredResourceAccess }
                if ($Body.optionalClaims) { $fixture.app.optionalClaims = $Body.optionalClaims }
                if ($Body.resourceId) {
                    if ($fixture.failConsent) { throw 'Consent failure' }
                    $fixture.grants[$Body.resourceId] = $Body
                }
                return
            }
            if ($Uri -match '/organization') { return @{ value = @(@{ id = $tenantGuid; tenantType = 'CIAM' }) } }
            if ($fixture.takenName -and $Uri -match 'displayName eq ' -and [uri]::UnescapeDataString($Uri) -notmatch "eq '$($fixture.takenName)'") { return @{ value = @() } }
            if ($fixture.newApp -and $Uri -match '/applications') { return @{ value = @() } }
            if ($Uri -match '/applications') { return @{ value = @($fixture.app) } }
            if ($Uri -match '/servicePrincipals.*appId eq ''([^'']+)''') {
                $id = $Matches[1]
                $permissions = foreach ($name in 'User.Read','User.ReadWrite','Me.UserAuthenticationMethod.Passkey.ReadWrite') {
                    @{ id = $name; value = $name; isEnabled = $true }
                }
                return @{ value = @(@{ id = $id; appId = $id; oauth2PermissionScopes = $permissions }) }
            }
            if ($Uri -match '/oauth2PermissionGrants.*resourceId eq ''([^'']+)''') {
                return @{ value = @($fixture.grants[$Matches[1]] | Where-Object { $_ }) }
            }
            throw "Unexpected Graph request $Uri"
        }
    }
    It 'previews without writes and creates without implicit consent' {
        $fixture.newApp = $true
        $params.Remove('ClientId')
        $params.Apply = $false
        & $command @params
        Assert-EqualValue $fixture.writes.Count 0
        $params.Apply = $true
        & $command @params
        Assert-EqualValue $fixture.writes.Count 2
        Assert-EqualValue $fixture.writes[0].displayName 'Account Portal for Entra External ID Lab'
        Assert-EqualValue $fixture.writes[0].requiredResourceAccess[0].resourceAccess.Count 2
        Assert-EqualValue $fixture.writes[1].appId $clientGuid
        Assert-EqualValue $fixture.writes[0].optionalClaims.idToken[0].name 'login_hint'
    }
    It 'adds the sign-out claim once and keeps the other claims' {
        $fixture.app.optionalClaims = @{ idToken = @(@{ name = 'email' }); accessToken = @(@{ name = 'acct' }) }
        & $command @params
        $claims = @($fixture.writes | Where-Object { $_.optionalClaims })[0].optionalClaims
        Assert-EqualValue (($claims.idToken | ForEach-Object { $_.name }) -join ',') 'email,login_hint'
        Assert-EqualValue $claims.accessToken[0].name 'acct'
        $fixture.app.optionalClaims = $claims
        $fixture.writes.Clear()
        & $command @params
        Assert-EqualValue @($fixture.writes | Where-Object { $_.optionalClaims }).Count 0
    }
    It 'rejects a name-only match' {
        $params.Remove('ClientId')
        $failure = ''
        try { & $command @params } catch { $failure = $_.Exception.Message }
        Assert-EqualValue ($failure -like 'Found *') $true
        Assert-EqualValue $fixture.writes.Count 0
    }
    It 'finds an app that still has an earlier default name' {
        $params.Remove('ClientId')
        foreach ($name in 'Entra External ID Account Portal Lab', 'EEID Customer Account Portal Lab') {
            $fixture.takenName = $name
            $failure = ''
            try { & $command @params } catch { $failure = $_.Exception.Message }
            Assert-EqualValue ($failure -like "Found $name *") $true
        }
        Assert-EqualValue $fixture.writes.Count 0
    }
    It 'rejects the wrong tenant' {
        $fixture.tenant = 'other'
        $failure = ''
        try { & $command @params } catch { $failure = $_.Exception.Message }
        Assert-EqualValue ($failure -like 'Connected tenant*') $true
        Assert-EqualValue $fixture.writes.Count 0
    }
    It 'rejects additional redirects' {
        $fixture.app.spa.redirectUris += 'https://other.test'
        $failure = ''
        try { & $command @params } catch { $failure = $_.Exception.Message }
        Assert-EqualValue ($failure -like 'Review unexpected*') $true
        Assert-EqualValue $fixture.writes.Count 0
    }
    It 'refuses to remove unmanaged scopes' {
        $fixture.grants['00000003-0000-0000-c000-000000000000'] = @{ scope = 'Other' }
        $failure = ''
        try { & $command @params -GrantConsent } catch { $failure = $_.Exception.Message }
        Assert-EqualValue ($failure -like 'Unmanaged permissions*') $true
        Assert-EqualValue $fixture.writes.Count 0
    }
    It 'keeps the admin session in this process and always disconnects' {
        & $command @params
        Assert-EqualValue $fixture.contextScope 'Process'
        Assert-EqualValue $fixture.disconnects 1
        $fixture.tenant = 'other'
        try { & $command @params } catch { $null = $_ }
        Assert-EqualValue $fixture.disconnects 2
    }
    It 'requests no Graph permissions when the profile is excluded' {
        & $command @params -ExcludeProfile -GrantConsent
        Assert-EqualValue $fixture.app.requiredResourceAccess.Count 1
        Assert-EqualValue $fixture.app.requiredResourceAccess[0].resourceAppId '6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9'
        Assert-EqualValue $fixture.grants.Count 1
        Assert-EqualValue $fixture.grants.ContainsKey('00000003-0000-0000-c000-000000000000') $false
    }
    It 'refuses to drop an existing profile grant silently' {
        $fixture.grants['00000003-0000-0000-c000-000000000000'] = @{ scope = 'User.Read User.ReadWrite' }
        $failure = ''
        try { & $command @params -ExcludeProfile -GrantConsent } catch { $failure = $_.Exception.Message }
        Assert-EqualValue ($failure -like 'Unmanaged permissions*') $true
        Assert-EqualValue $fixture.writes.Count 0
    }
    It 'renames in place with no additional changes' {
        & $command @params -RenameOnly
        Assert-EqualValue $fixture.writes.Count 1
        Assert-EqualValue $fixture.writes[0].Count 1
        Assert-EqualValue $fixture.writes[0].displayName 'Account Portal for Entra External ID Lab'
    }
    It 'requires explicit consent and retries without repeating completed writes' {
        & $command @params
        Assert-EqualValue $fixture.writes.Count 1
        $fixture.failConsent = $true
        $failure = ''
        try { & $command @params -GrantConsent } catch { $failure = $_.Exception.Message }
        Assert-EqualValue ($failure -like 'Consent failure') $true
        $fixture.failConsent = $false
        $fixture.writes.Clear()
        & $command @params -GrantConsent
        Assert-EqualValue $fixture.writes.Count 2
        $fixture.writes.Clear()
        & $command @params -GrantConsent
        Assert-EqualValue $fixture.writes.Count 0
    }
}
