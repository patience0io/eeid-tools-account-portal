Describe 'Password conversion (offline directory)' {
    BeforeEach {
        $scriptDir = New-Item -ItemType Directory -Path "$TestDrive/$([guid]::NewGuid())/scripts" -Force
        foreach ($name in 'Convert-EmailCodeAccount.ps1', 'Test-PasswordConversion.ps1') {
            (Get-Content "$PSScriptRoot/$name" -Raw).Replace('Import-Module Microsoft.Graph.Authentication -ErrorAction Stop', '') |
                Set-Content -LiteralPath (Join-Path $scriptDir $name)
        }
        $command = Join-Path $scriptDir 'Convert-EmailCodeAccount.ps1'
        $tenantGuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
        $oldId = '11111111-2222-3333-4444-555555555555'
        $address = 'ada@example.com'
        $domain = 'contoso.onmicrosoft.com'
        $recordFile = Join-Path $scriptDir "../.conversion-history/$oldId.json"
        $archived = "$oldId@archived.invalid"
        $convert = @{ TenantId = $tenantGuid; UserId = $oldId; Reference = 'ABCDE-23456'; Apply = $true }
        $undo = @{ TenantId = $tenantGuid; UserId = $oldId; Undo = $true; Apply = $true }
        $finish = $convert + @{ Finish = $true }

        $code = @{ signInType = 'federated'; issuer = 'mail'; issuerAssignedId = $address }
        $upn = @{ signInType = 'userPrincipalName'; issuer = $domain; issuerAssignedId = "x@$domain" }
        $fixture = @{
            users = @{}; writes = [System.Collections.ArrayList]::new(); failOnce = $null; breakAt = $null; broken = $false; tenant = $tenantGuid; connects = 0; disconnects = 0
            memberOf = @{ $oldId = @(
                @{ '@odata.type' = '#microsoft.graph.group'; id = 'g-members'; displayName = 'Members'; groupTypes = @(); securityEnabled = $true }
                @{ '@odata.type' = '#microsoft.graph.group'; id = 'g-rule'; displayName = 'By rule'; groupTypes = @('DynamicMembership') }
                @{ '@odata.type' = '#microsoft.graph.group'; id = 'g-admin'; displayName = 'Admins'; groupTypes = @(); isAssignableToRole = $true }
            ) }
            methods = @{}; resetEmail = @{}; refuse = 0; refuseNew = 0; keepsAddress = $true; allowsInPlace = $false
        }
        $fixture.users[$oldId] = @{
            id = $oldId; accountEnabled = $true; mail = $address; proxyAddresses = @("SMTP:$address"); identities = @($code, $upn)
            displayName = 'Ada'; givenName = 'Ada'; otherMails = @($address); extension_abc_loyaltyId = '42'
        }
        function Assert-EqualValue($Actual, $Expected) { if ($Actual -ne $Expected) { throw "Expected $Expected, got $Actual" } }
        function Assert-Match($Actual, $Pattern) { if ($Actual -notmatch $Pattern) { throw "Expected a match for $Pattern, got $Actual" } }
        function Get-Failure([scriptblock]$Action) { try { & $Action 3>$null 6>$null | Out-Null } catch { return $_.Exception.Message }; return '' }
        function Get-NewUser { return @($fixture.users.Values | Where-Object { $_.id -ne $oldId })[0] }
        function Assert-Original {
            $user = $fixture.users[$oldId]
            Assert-EqualValue $user.accountEnabled $true
            Assert-EqualValue $user.mail $address
            Assert-EqualValue $user.identities[0].signInType 'federated'
            Assert-EqualValue $user.identities[0].issuerAssignedId $address
            Assert-EqualValue ($user.proxyAddresses -contains "SMTP:$address") $true
        }
        function Start-Sleep { }
        function Connect-MgGraph($ContextScope, $Scopes) { $fixture.connects++; $fixture.contextScope = $ContextScope; $fixture.scopes = $Scopes }
        function Disconnect-MgGraph { $fixture.disconnects++ }
        function Get-MgContext { @{ TenantId = $fixture.tenant; Account = 'admin@contoso.com' } }
        function Test-Taken($Body, $Except) {
            foreach ($user in $fixture.users.Values) {
                if ($user.id -eq $Except) { continue }
                if ($Body.mail -and @($user.proxyAddresses | Where-Object { ($_ -replace '^smtp:', '') -eq $Body.mail }).Count) { return $true }
                foreach ($item in $Body.identities) {
                    if (@($user.identities | Where-Object { $_.issuer -eq $item.issuer -and $_.issuerAssignedId -eq $item.issuerAssignedId }).Count) { return $true }
                }
            }
            return $false
        }
        function Invoke-MgGraphRequest($Method, $Uri, $Body) {
            $path = [uri]::UnescapeDataString(($Uri -replace '^https://graph\.microsoft\.com/(v1\.0|beta)', ''))
            $isBeta = $Uri -match '/beta/'
            if ($Method -ne 'GET' -and $path -notmatch 'getAvailableExtensionProperties') {
                if ($fixture.breakAt -and "$Method $path" -match $fixture.breakAt) { $fixture.broken = $true }
                if ($fixture.broken) { throw 'ServiceUnavailable' }
                if ($fixture.failOnce -and "$Method $path $($Body.Keys -join ',')" -match $fixture.failOnce) { $fixture.failOnce = $null; throw 'BadRequest: stubbed failure' }
                [void]$fixture.writes.Add(@{ method = $Method; path = $path; body = $Body })
            }
            if ($path -match '^/organization') {
                return @{ value = @(@{ id = $tenantGuid; tenantType = 'CIAM'; displayName = 'Lab'; verifiedDomains = @(@{ name = $domain; isInitial = $true }) }) }
            }
            if ($path -match 'getAvailableExtensionProperties') { return @{ value = @(@{ name = 'extension_abc_loyaltyId'; targetObjects = @('User') }) } }
            if ($path -match "^/users\?.*(?:issuerAssignedId eq|mail eq|p eq) '(?:smtp:)?([^']*)'") {
                $wanted = $Matches[1]
                return @{ value = @($fixture.users.Values | Where-Object {
                    $_.mail -eq $wanted -or @($_.identities | Where-Object { $_.issuerAssignedId -eq $wanted }).Count -or
                    @($_.proxyAddresses | Where-Object { ($_ -replace '^smtp:', '') -eq $wanted }).Count
                } | ForEach-Object { @{ id = $_.id } }) }
            }
            if ($path -match '^/groups/') { return }
            if ($path -match '^/me/transitiveMemberOf') { return @{ value = @(@{ displayName = 'User Administrator' }) } }
            if ($path -eq '/users') {
                if (Test-Taken $Body '') { throw 'BadRequest: Another object with the same value for property proxyAddresses already exists.' }
                $user = @{} + $Body
                $user.id = [guid]::NewGuid().ToString()
                $user.identities = @($Body.identities) + @{ signInType = 'userPrincipalName'; issuer = $domain; issuerAssignedId = "$($user.id)@$domain" }
                $user.proxyAddresses = @("SMTP:$($Body.mail)")
                $fixture.users[$user.id] = $user
                return $user
            }
            if ($path -notmatch '^/users/([^/?]+)([^?]*)') { throw "Unexpected request $Method $path" }
            $id = $Matches[1]
            $rest = $Matches[2]
            $user = $fixture.users[$id]
            if (-not $user) { throw 'NotFound: 404' }
            switch -Regex ($rest) {
                '^/memberOf' { return @{ value = @($fixture.memberOf[$id] | Where-Object { $_ }) } }
                '^/appRoleAssignments' {
                    return @{ value = @(@{ principalId = $id; resourceDisplayName = 'Shop'; appRoleId = 'r1' }, @{ principalId = 'g-members'; resourceDisplayName = 'Via group'; appRoleId = 'r2' }) }
                }
                '^/revokeSignInSessions' { return }
                '^/authentication/emailMethods' {
                    $left = if ($id -eq $oldId) { 'refuse' } else { 'refuseNew' }
                    if ($fixture[$left] -gt 0) {
                        $fixture[$left]--
                        throw "Response status code does not indicate success: Forbidden (Forbidden).`nHTTP/2.0 403 Forbidden`nrequest-id: 1`n`n{`"error`":{`"code`":`"accessDenied`",`"message`":`"Request Authorization failed`"}}"
                    }
                    if ($Method -ne 'GET') { $fixture.resetEmail[$id] = $Body.emailAddress; return }
                    return @{ value = @(if ($fixture.resetEmail[$id]) { @{ emailAddress = $fixture.resetEmail[$id] } }) }
                }
                '^/authentication/methods' { return @{ value = @($fixture.methods[$id] | Where-Object { $_ }) } }
            }
            if ($rest) { return }
            if ($Method -eq 'DELETE') { $fixture.users.Remove($id); return }
            if ($Method -eq 'GET') { return @{} + $user }
            if ($Body.ContainsKey('proxyAddresses') -and -not $isBeta) { throw 'BadRequest: proxyAddresses is read-only' }
            if (Test-Taken $Body $id) { throw 'BadRequest: ObjectConflict' }
            if ($Body.identities) {
                foreach ($item in $Body.identities) { if ($item -isnot [hashtable]) { throw 'Identities must be plain hashtables' } }
                $local = { param($list) @($list | Where-Object { $_.signInType -in 'emailAddress', 'userName' }).Count }
                if ((& $local $Body.identities) -and -not (& $local $user.identities) -and -not $fixture.allowsInPlace) { throw 'BadRequest: local identity not allowed' }
            }
            foreach ($key in $Body.Keys) { $user[$key] = $Body[$key] }
            if ($Body.mail) {
                $rest = @($user.proxyAddresses | Where-Object { ($_ -replace '^smtp:', '') -ne $Body.mail } | ForEach-Object { $_ -replace '^SMTP:', 'smtp:' })
                $user.proxyAddresses = @("SMTP:$($Body.mail)") + $(if ($fixture.keepsAddress) { $rest })
            }
        }
    }
    It 'previews everything that will and will not carry over, without writing' {
        $convert.Apply = $false
        $text = (& $command @convert 6>&1 | Out-String)
        foreach ($expected in 'NEW object ID', 'extension_abc_loyaltyId', '  Members\r?\n', 'By rule - NOT copied', 'Admins - NOT copied', 'by hand: Shop') { Assert-Match $text $expected }
        if ($text -match 'Via group') { throw 'Roles that come from groups follow the group.' }
        Assert-EqualValue $fixture.writes.Count 0
        Assert-EqualValue (Test-Path $recordFile) $false
        Assert-EqualValue $fixture.scopes.Count 1
        Assert-EqualValue $fixture.contextScope 'Process'
        Assert-EqualValue $fixture.disconnects 1
    }
    It 'creates a new account, frees the address, and copies details but no groups' {
        $text = (& $command @convert 6>&1 | Out-String)
        $old = $fixture.users[$oldId]
        $new = Get-NewUser
        Assert-EqualValue $old.accountEnabled $false
        Assert-EqualValue $old.identities[0].issuerAssignedId $archived
        Assert-EqualValue ($archived.Length -le 64) $true
        Assert-EqualValue (($old.proxyAddresses -join ',') -match 'ada@') $false
        Assert-EqualValue $new.mail $address
        Assert-EqualValue $new.identities[0].signInType 'emailAddress'
        Assert-EqualValue $new.identities[0].issuer $domain
        Assert-EqualValue $new.displayName 'Ada'
        Assert-EqualValue $new.extension_abc_loyaltyId '42'
        Assert-EqualValue $fixture.resetEmail[$new.id] $address
        Assert-EqualValue @($fixture.writes | Where-Object { $_.path -like '/groups/*' }).Count 0
        Assert-EqualValue @($fixture.writes | Where-Object { $_.method -eq 'DELETE' }).Count 0
        # Neither the password nor the reference may be shown or saved where they don't belong.
        $password = $new.passwordProfile.password
        Assert-EqualValue ($text.Contains($password) -or (Get-Content $recordFile -Raw).Contains($password)) $false
        Assert-EqualValue ($text -match 'ABCDE') $false
        Assert-Match (Get-Failure { & $command @convert }) 'already has a conversion'
    }
    It 'changes nothing when the admin lacks the role for sign-in methods' {
        $fixture.refuse = 1000
        $message = Get-Failure { & $command @convert }
        Assert-Match $message 'nothing was changed.*Authentication Administrator.*active roles: User Administrator.*accessDenied: Request Authorization failed$'
        if ($message -match 'request-id') { throw 'The message still holds response headers.' }
        Assert-EqualValue $fixture.writes.Count 0
        Assert-EqualValue (Test-Path $recordFile) $false
        Assert-Original
    }
    It 'waits when Graph refuses a brand new account at first' {
        $fixture.refuseNew = 3
        & $command @convert 6>$null
        $new = Get-NewUser
        Assert-EqualValue $new.accountEnabled $true
        Assert-EqualValue $fixture.resetEmail[$new.id] $address
    }
    It 'restores the original account whichever step fails' {
        foreach ($step in 'PATCH .* identities$', 'PATCH .* mail$', 'PATCH .* proxyAddresses$', 'POST /users ', 'POST .*emailMethods') {
            $fixture.failOnce = $step
            Assert-Match (Get-Failure { & $command @convert }) 'Nothing was converted'
            Assert-EqualValue $fixture.failOnce $null
            Assert-Original
            foreach ($user in @($fixture.users.Values | Where-Object { $_.id -ne $oldId })) { Assert-EqualValue $user.accountEnabled $false; $fixture.users.Remove($user.id) }
        }
    }
    It 'says so clearly when it cannot restore, and undo can finish the job later' {
        $fixture.breakAt = '^POST /users$'
        Assert-Match (Get-Failure { & $command @convert }) 'NOT fully restored'
        Assert-EqualValue $fixture.users[$oldId].accountEnabled $false
        $fixture.breakAt = $null
        $fixture.broken = $false
        & $command @undo 6>$null
        Assert-Original
    }
    It 'undoes a finished conversion and disables the new account' {
        & $command @convert 6>$null
        & $command @undo 6>$null
        Assert-Original
        Assert-EqualValue (Get-NewUser).accountEnabled $false
        Assert-Match (Get-Failure { & $command @undo }) 'already undone'
        # The same customer can be converted again.
        & $command @convert 6>$null
        Assert-EqualValue $fixture.users[$oldId].accountEnabled $false
    }
    It 'gives groups to the new account only with MFA and the right reference' {
        & $command @convert 6>$null
        $new = (Get-NewUser).id
        $finish.Reference = 'ZZZZZ-99999'
        Assert-Match (Get-Failure { & $command @finish }) 'reference does not match'
        $finish.Reference = 'abcde 23456'
        $fixture.methods[$new] = @(@{ '@odata.type' = '#microsoft.graph.passwordAuthenticationMethod' }, @{ '@odata.type' = '#microsoft.graph.emailAuthenticationMethod' })
        Assert-Match (Get-Failure { & $command @finish }) 'has not set up MFA'
        Assert-EqualValue @($fixture.writes | Where-Object { $_.path -like '/groups/*' }).Count 0
        $fixture.methods[$new] += @{ '@odata.type' = '#microsoft.graph.softwareOathAuthenticationMethod' }
        & $command @finish 6>$null
        $added = @($fixture.writes | Where-Object { $_.path -like '/groups/*' })
        Assert-EqualValue $added.Count 1
        Assert-EqualValue $added[0].path '/groups/g-members/members/$ref'
        Assert-EqualValue $added[0].body.'@odata.id' "https://graph.microsoft.com/v1.0/directoryObjects/$new"
        Assert-Match (Get-Failure { & $command @finish }) 'is finished'
    }
    It 'does not bring back a group the customer lost in the meantime' {
        & $command @convert 6>$null
        $fixture.methods[(Get-NewUser).id] = @(@{ '@odata.type' = '#microsoft.graph.phoneAuthenticationMethod' })
        $fixture.memberOf[$oldId] = @()
        & $command @finish 6>$null
        Assert-EqualValue @($fixture.writes | Where-Object { $_.path -like '/groups/*' }).Count 0
    }
    It 'changes an account in place when it already has a password sign-in' {
        $fixture.users[$oldId].identities = @($code, @{ signInType = 'userName'; issuer = $domain; issuerAssignedId = 'ada' }, $upn)
        & $command @convert 6>$null
        $user = $fixture.users[$oldId]
        Assert-EqualValue $fixture.users.Count 1
        Assert-EqualValue $user.accountEnabled $true
        Assert-EqualValue (($user.identities | ForEach-Object { $_.signInType }) -join ',') 'userName,userPrincipalName,emailAddress'
        & $command @undo 6>$null
        Assert-EqualValue $user.identities[0].issuer 'mail'
        Assert-EqualValue $user.identities.Count 3
    }
    It 'refuses accounts it cannot convert safely' {
        $user = $fixture.users[$oldId]
        $google = @{ signInType = 'federated'; issuer = 'google.com'; issuerAssignedId = '1' }
        $cases = @(
            @{ set = { $user.identities = @($code, $google, $upn) }; expect = 'other sign-in methods' }
            @{ set = { $user.identities = @(@{ signInType = 'emailAddress'; issuer = $domain; issuerAssignedId = $address }, $upn) }; expect = 'does not sign in with emailed codes' }
            @{ set = { $user.identities = @($code, @{ signInType = 'emailAddress'; issuer = $domain; issuerAssignedId = 'b@example.com' }, $upn) }; expect = 'other sign-in methods' }
            @{ set = { $user.identities = @($code, $upn); $user.accountEnabled = $false }; expect = 'disabled' }
            @{ set = { $user.accountEnabled = $true; $user.onPremisesSyncEnabled = $true }; expect = 'synced' }
            @{ set = { $user.onPremisesSyncEnabled = $null; $fixture.memberOf[$oldId] += @{ '@odata.type' = '#microsoft.graph.directoryRole'; displayName = 'Global Administrator' } }; expect = 'administrator' }
            @{ set = { $fixture.memberOf[$oldId] = @(); $fixture.users['other'] = @{ id = 'other'; mail = 'x@example.com'; proxyAddresses = @("smtp:$address"); identities = @() } }; expect = 'Another account' }
        )
        foreach ($case in $cases) { . $case.set; Assert-Match (Get-Failure { & $command @convert }) $case.expect }
        $fixture.users.Remove('other')
        $fixture.tenant = 'other'
        Assert-Match (Get-Failure { & $command @convert }) 'Connected tenant'
        $convert.Reference = 'please'
        Assert-Match (Get-Failure { & $command @convert }) 'not a reference'
        Assert-Match (Get-Failure { & $command @undo }) 'no record'
        Assert-EqualValue $fixture.writes.Count 0
    }
    It 'the tenant test reports what Graph does and deletes only its own accounts' {
        $check = Join-Path $scriptDir 'Test-PasswordConversion.ps1'
        & $check -TenantId $tenantGuid 6>$null
        Assert-EqualValue $fixture.connects 0
        $text = (& $check -TenantId $tenantGuid -Apply 6>&1 | Out-String)
        foreach ($expected in 'same account\?[^\r\n]*\r?\n +No\.', 'codes be changed\?\r?\n +Yes', 'mail free the old address\?\r?\n +No, it stays', 'old address refused\?\r?\n +Yes, because', 'new customer\?\r?\n +Yes, straight away',
            'beta API free the old address\?\r?\n +Yes', '30 days\.\)\r?\n +Yes', 'whole conversion work\?\r?\n +Yes', 'be undone\?\r?\n +Yes') { Assert-Match $text $expected }
        Assert-EqualValue $fixture.users.Count 1
        Assert-Original
        Assert-EqualValue @(Get-ChildItem (Join-Path $scriptDir '../.conversion-history')).Count 0
        Assert-EqualValue $fixture.disconnects 1
    }
    It 'the tenant test names a missing role, and does not try the conversion' {
        $fixture.refuseNew = 1000
        $text = (& (Join-Path $scriptDir 'Test-PasswordConversion.ps1') -TenantId $tenantGuid -Apply 6>&1 | Out-String)
        Assert-Match $text 'new customer\?\r?\n +No\. You need the Authentication Administrator role.*active roles: User Administrator'
        Assert-Match $text 'conversion was not tried'
        Assert-EqualValue $fixture.users.Count 1
    }
    It 'the tenant test says how long Graph took, and checks the account after a failed conversion' {
        $fixture.refuseNew = 2
        $fixture.failOnce = 'POST .*emailMethods'
        $text = (& (Join-Path $scriptDir 'Test-PasswordConversion.ps1') -TenantId $tenantGuid -Apply 6>&1 | Out-String)
        Assert-Match $text 'about 6 seconds'
        Assert-Match $text 'whole conversion work\?\r?\n +No\. Nothing was converted'
        Assert-Match $text 'original account as it was\?\r?\n +Yes'
        Assert-EqualValue $fixture.users.Count 1
    }
}
