targetScope = 'resourceGroup'

@description('Azure region for supporting resources such as Log Analytics. Front Door is global.')
param location string = resourceGroup().location

@description('Front Door profile name.')
param frontDoorName string = 'eeid-passkey-afd'

@description('Front Door endpoint name. Must be globally unique.')
param frontDoorEndpointName string = 'eeid-passkey-${uniqueString(resourceGroup().id)}'

@description('External tenant subdomain, the part before .ciamlogin.com.')
param tenantSubdomain string

@description('External tenant ID GUID.')
param tenantId string

@description('Verified custom URL hostname, for example login.contoso.com.')
param customDomain string

@description('Exact SPA origin allowed to call the credential API, for example https://auth.login.contoso.com.')
param corsAllowedOrigin string

@allowed([
  'Standard_AzureFrontDoor'
  'Premium_AzureFrontDoor'
])
param frontDoorSkuName string = 'Standard_AzureFrontDoor'

@description('Set true only if features.passwordChange is enabled in portalConfig.js (adds PUT to credential-API CORS).')
param enablePasswordChange bool = false

@description('Attach an optional Azure Front Door WAF policy (starts in Detection mode by default).')
param enableWaf bool = false

@allowed([
  'Detection'
  'Prevention'
])
param wafMode string = 'Detection'

@description('Enable Microsoft Default Rule Set inside the WAF policy (requires Premium_AzureFrontDoor).')
param enableManagedWafRules bool = false

@description('Per-IP rate limit per minute on credential API endpoints when WAF is enabled.')
param credentialApiRateLimitPerMinute int = 60

@description('Deploy an Azure Static Web App to host the built SPA.')
param deployStaticWebApp bool = true

@description('Azure Static Web App name.')
param staticWebAppName string = 'eeid-account-portal-${uniqueString(resourceGroup().id)}'

@description('Azure Static Web Apps region.')
@allowed([
  'westus2'
  'centralus'
  'eastus2'
  'westeurope'
  'eastasia'
])
param staticWebAppLocation string = 'eastus2'

@allowed([
  'Free'
  'Standard'
])
param staticWebAppSkuName string = 'Standard'

@description('Log Analytics workspace name used for Front Door metrics and optional WAF logs.')
param logAnalyticsName string = 'eeid-passkey-logs'

@description('Deploy the optional API for changing usernames and sign-in emails. Read docs/IDENTITY-CHANGES.md first.')
param deployIdentityApi bool = false

@description('Identity API settings. Required when deployIdentityApi is true.')
param identityApi {
  @description('Client ID of the portal SPA.')
  portalClientId: string
  @description('Client ID printed by scripts/Register-IdentityApi.ps1.')
  apiClientId: string
  @description('Mailbox that sends customer email. See docs/IDENTITY-CHANGES.md.')
  emailSender: string
  supportContact: string
  portalName: string
  @description('Look of customer emails: elegant, simple, or your own file in identity-api/templates. Default elegant. See docs/EMAILS.md.')
  emailTemplate: string?
  functionAppName: string?
  location: string?
  @description('Requests allowed per client IP per minute. Default 100.')
  rateLimitPerMinute: int?
  allowEmailOtp: bool?
  syncMail: bool?
  @description('Let customers who sign in with emailed codes ask support for a password. See docs/PASSWORD-CONVERSION.md. Default off.')
  passwordConversion: ('off' | 'request')?
  @description('Mailbox that receives those requests. Required with request.')
  supportEmail: string?
  @description('Certificate the API signs in with. Default identity-api. Change it only to renew.')
  certificateName: string?
}?

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: logAnalyticsName
  location: location
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
  }
}

module frontDoor './modules/frontdoor.bicep' = {
  name: 'passkeyFrontDoor'
  params: {
    frontDoorName: frontDoorName
    frontDoorEndpointName: frontDoorEndpointName
    frontDoorSkuName: frontDoorSkuName
    originUrl: '${tenantSubdomain}.ciamlogin.com'
    tenantId: tenantId
    customDomain: customDomain
    corsAllowedOrigin: corsAllowedOrigin
    logAnalyticsName: logAnalytics.name
    enablePasswordChange: enablePasswordChange
    enableWaf: enableWaf
    collectWafLogs: enableWaf || deployIdentityApi
    wafMode: wafMode
    enableManagedWafRules: enableManagedWafRules
    credentialApiRateLimitPerMinute: credentialApiRateLimitPerMinute
  }
}

module staticWebApp './modules/staticwebapp.bicep' = if (deployStaticWebApp) {
  name: 'accountPortalSpa'
  params: {
    staticWebAppName: staticWebAppName
    location: staticWebAppLocation
    skuName: staticWebAppSkuName
  }
}

module identityChangeApi './modules/identityapi.bicep' = if (deployIdentityApi) {
  name: 'identityChangeApi'
  params: {
    location: identityApi!.?location ?? location
    functionAppName: identityApi!.?functionAppName ?? 'eeid-identity-${uniqueString(resourceGroup().id)}'
    externalTenantId: tenantId
    authorityHost: customDomain
    portalClientId: identityApi!.portalClientId
    apiClientId: identityApi!.apiClientId
    portalOrigin: corsAllowedOrigin
    frontDoorId: frontDoor.outputs.frontDoorId
    emailSender: identityApi!.emailSender
    supportContact: identityApi!.supportContact
    portalName: identityApi!.portalName
    emailTemplate: identityApi!.?emailTemplate ?? 'elegant'
    allowEmailOtp: identityApi!.?allowEmailOtp ?? false
    syncMail: identityApi!.?syncMail ?? false
    passwordConversion: identityApi!.?passwordConversion ?? 'off'
    supportEmail: identityApi!.?supportEmail ?? ''
    certificateName: identityApi!.?certificateName ?? 'identity-api'
    logAnalyticsName: logAnalytics.name
  }
}

// The API is only reachable through this endpoint, which always has a WAF policy.
module identityChangeFrontDoor './modules/identityapi-frontdoor.bicep' = if (deployIdentityApi) {
  name: 'identityChangeFrontDoor'
  params: {
    frontDoorProfileName: frontDoorName
    frontDoorSkuName: frontDoorSkuName
    functionHostName: identityChangeApi!.outputs.hostName
    rateLimitPerMinute: identityApi!.?rateLimitPerMinute ?? 100
  }
}

output FRONTDOOR_ENDPOINT string = frontDoor.outputs.frontDoorEndpointHostName
output CUSTOM_DOMAIN string = customDomain
output CUSTOM_DOMAIN_DNS_TXT_NAME string = frontDoor.outputs.customDomainValidationDnsTxtRecordName
output CUSTOM_DOMAIN_DNS_TXT_VALUE string = frontDoor.outputs.customDomainValidationDnsTxtRecordValue
output CUSTOM_DOMAIN_DNS_EXPIRY string = frontDoor.outputs.customDomainValidationExpiry
output AUTHORITY string = 'https://${customDomain}/${tenantId}'
output CREDENTIAL_API string = 'https://${customDomain}/${tenantId}/api/v1.0/me/methods'
output WAF_POLICY_ID string = frontDoor.outputs.wafPolicyId
// False when enableManagedWafRules was ignored, for example on the Standard SKU.
output MANAGED_WAF_RULES_ACTIVE bool = frontDoor.outputs.managedWafRulesActive
output STATIC_WEB_APP_NAME string = deployStaticWebApp ? staticWebApp!.outputs.staticWebAppName : ''
output STATIC_WEB_APP_HOSTNAME string = deployStaticWebApp ? staticWebApp!.outputs.defaultHostname : ''
output IDENTITY_API_NAME string = deployIdentityApi ? identityChangeApi!.outputs.functionAppName : ''
output IDENTITY_API_ORIGIN string = deployIdentityApi ? identityChangeFrontDoor!.outputs.origin : ''
// For checking that direct access is refused. Never use it in the portal.
output IDENTITY_API_DIRECT_HOST string = deployIdentityApi ? identityChangeApi!.outputs.hostName : ''
output IDENTITY_API_PRINCIPAL_ID string = deployIdentityApi ? identityChangeApi!.outputs.principalId : ''
output IDENTITY_API_KEY_VAULT string = deployIdentityApi ? identityChangeApi!.outputs.keyVaultName : ''
