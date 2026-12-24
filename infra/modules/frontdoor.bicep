@description('Front Door profile name')
param frontDoorName string

@description('Front Door endpoint name')
param frontDoorEndpointName string

@allowed([
  'Standard_AzureFrontDoor'
  'Premium_AzureFrontDoor'
])
param frontDoorSkuName string = 'Standard_AzureFrontDoor'

@description('External ID origin host, for example contoso.ciamlogin.com')
param originUrl string

@description('External tenant ID GUID')
param tenantId string

@description('Verified custom URL hostname')
param customDomain string

@description('Exact SPA origin allowed to call the credential API')
param corsAllowedOrigin string

@description('Existing Log Analytics workspace name')
param logAnalyticsName string

@description('Set true only if features.passwordChange is enabled in portalConfig.js.')
param enablePasswordChange bool = false

@description('Attach an optional Azure Front Door WAF policy to the custom domain.')
param enableWaf bool = false

@description('Collect WAF logs even when this domain has no WAF policy, because the identity API has its own.')
param collectWafLogs bool = enableWaf

@allowed([
  'Detection'
  'Prevention'
])
param wafMode string = 'Detection'

@description('Enable Microsoft Default Rule Set inside the WAF policy (requires Premium_AzureFrontDoor).')
param enableManagedWafRules bool = false

@description('Per-IP rate limit threshold per minute on credential API endpoints when WAF is enabled.')
param credentialApiRateLimitPerMinute int = 60

var wafPolicyName = replace(replace('${frontDoorName}waf', '-', ''), '_', '')

resource frontDoorProfile 'Microsoft.Cdn/profiles@2024-09-01' = {
  name: frontDoorName
  location: 'global'
  sku: {
    name: frontDoorSkuName
  }
}

resource frontDoorEndpoint 'Microsoft.Cdn/profiles/afdEndpoints@2024-09-01' = {
  name: frontDoorEndpointName
  parent: frontDoorProfile
  location: 'global'
  properties: {
    enabledState: 'Enabled'
  }
}

// Health probes are intentionally omitted: ciamlogin.com returns 4xx at '/' and
// probing it would mark the External ID origin unhealthy.
resource frontDoorOriginGroup 'Microsoft.Cdn/profiles/originGroups@2024-09-01' = {
  name: replace(originUrl, '.', '-')
  parent: frontDoorProfile
  properties: {
    loadBalancingSettings: {
      sampleSize: 4
      successfulSamplesRequired: 3
    }
  }
}

resource frontDoorOrigin 'Microsoft.Cdn/profiles/originGroups/origins@2024-09-01' = {
  name: replace(originUrl, '.', '-')
  parent: frontDoorOriginGroup
  properties: {
    hostName: originUrl
    httpPort: 80
    httpsPort: 443
    originHostHeader: originUrl
    priority: 1
    weight: 1000
    enforceCertificateNameCheck: true
  }
}

module frontDoorCustomDomain './frontdoor-customdomain.bicep' = {
  name: 'customDomain'
  params: {
    frontDoorProfileName: frontDoorProfile.name
    customDomain: customDomain
  }
}

module corsRules './frontdoor-rules-cors.bicep' = {
  name: 'corsRules'
  params: {
    frontDoorProfileName: frontDoorProfile.name
    corsAllowedOrigin: corsAllowedOrigin
    enablePasswordChange: enablePasswordChange
  }
}

module waf './frontdoor-waf.bicep' = if (enableWaf) {
  name: 'frontDoorWaf'
  params: {
    frontDoorProfileName: frontDoorProfile.name
    customDomainId: frontDoorCustomDomain.outputs.frontDoorCustomDomainId
    frontDoorSkuName: frontDoorSkuName
    tenantId: tenantId
    wafPolicyName: wafPolicyName
    wafMode: wafMode
    enableManagedWafRules: enableManagedWafRules
    enablePasswordChange: enablePasswordChange
    credentialApiRateLimitPerMinute: credentialApiRateLimitPerMinute
  }
}

// Hosted sign-in and standard OIDC/OAuth2 endpoints (including /oauth2/v2.0/token).
// Entra natively sends CORS headers on /oauth2/v2.0/token for registered SPA redirect URIs,
// so keeping /token on this route avoids breaking other SPAs that share this custom domain.
resource hostedRoute 'Microsoft.Cdn/profiles/afdEndpoints/routes@2024-09-01' = {
  name: 'hosted-signin'
  parent: frontDoorEndpoint
  dependsOn: [
    frontDoorOrigin
  ]
  properties: {
    originGroup: {
      id: frontDoorOriginGroup.id
    }
    customDomains: [
      {
        id: frontDoorCustomDomain.outputs.frontDoorCustomDomainId
      }
    ]
    supportedProtocols: [
      'Http'
      'Https'
    ]
    patternsToMatch: [
      '/*'
    ]
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Disabled'
    httpsRedirect: 'Enabled'
  }
}

// Credential management API route only: applies strict single-origin CORS and no-store caching.
resource apiRoute 'Microsoft.Cdn/profiles/afdEndpoints/routes@2024-09-01' = {
  name: 'credential-api'
  parent: frontDoorEndpoint
  dependsOn: [
    frontDoorOrigin
    hostedRoute
  ]
  properties: {
    originGroup: {
      id: frontDoorOriginGroup.id
    }
    ruleSets: [
      {
        id: corsRules.outputs.frontDoorRuleSetId
      }
    ]
    customDomains: [
      {
        id: frontDoorCustomDomain.outputs.frontDoorCustomDomainId
      }
    ]
    supportedProtocols: [
      'Https'
    ]
    patternsToMatch: [
      '/${tenantId}/api/v1.0/*'
    ]
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Disabled'
    httpsRedirect: 'Disabled'
  }
}

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = {
  name: logAnalyticsName
}

resource diagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'metrics'
  scope: frontDoorProfile
  properties: {
    workspaceId: logAnalytics.id
    logs: [
      {
        // Keep raw access logs off so authentication URLs and query strings are not stored.
        category: 'FrontDoorAccessLog'
        enabled: false
      }
      {
        category: 'FrontDoorWebApplicationFirewallLog'
        enabled: collectWafLogs
      }
    ]
    metrics: [
      {
        category: 'AllMetrics'
        enabled: true
      }
    ]
  }
}

output customDomainValidationDnsTxtRecordName string = frontDoorCustomDomain.outputs.customDomainValidationDnsTxtRecordName
output customDomainValidationDnsTxtRecordValue string = frontDoorCustomDomain.outputs.customDomainValidationDnsTxtRecordValue
output customDomainValidationExpiry string = frontDoorCustomDomain.outputs.customDomainValidationExpiry
output frontDoorEndpointHostName string = frontDoorEndpoint.properties.hostName
output frontDoorId string = frontDoorProfile.properties.frontDoorId
output wafPolicyId string = enableWaf ? waf!.outputs.wafPolicyId : ''
output managedWafRulesActive bool = enableWaf ? waf!.outputs.managedRulesActive : false
