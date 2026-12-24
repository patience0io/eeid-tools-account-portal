@description('Front Door profile name')
param frontDoorProfileName string

@description('Front Door custom domain resource ID to associate with the WAF policy')
param customDomainId string

@description('Front Door SKU; must match the Front Door profile SKU')
@allowed([
  'Standard_AzureFrontDoor'
  'Premium_AzureFrontDoor'
])
param frontDoorSkuName string

@description('External tenant ID GUID')
param tenantId string

@description('WAF policy name (alphanumeric only, 1-128 chars)')
param wafPolicyName string

@description('WAF enforcement mode. Start in Detection mode and verify sign-in and passkey flows before switching to Prevention.')
@allowed([
  'Detection'
  'Prevention'
])
param wafMode string = 'Detection'

@description('Enable Microsoft Default Rule Set (requires Premium_AzureFrontDoor). Keep wafMode=Detection until tuned against auth and WebAuthn traffic.')
param enableManagedWafRules bool = false

@description('Enable PUT method on credential API paths when password change is enabled.')
param enablePasswordChange bool = false

@description('Per-IP rate limit threshold per minute on credential API endpoints.')
param credentialApiRateLimitPerMinute int = 60

var allowedCredentialMethods = enablePasswordChange ? [
  'GET'
  'POST'
  'PUT'
  'DELETE'
  'OPTIONS'
] : [
  'GET'
  'POST'
  'DELETE'
  'OPTIONS'
]

// Entra accepts the tenant ID or any verified domain (such as contoso.onmicrosoft.com) in the
// path, so match any first segment. Decode first: %61pi is api. The pattern is anchored to the
// path because other apps on this domain may carry '/api/v1.0/' inside a redirect_uri.
var uriPrefix = '^(https?://[^/?#]+)?/+'
var credentialApiPattern = '${uriPrefix}[^/?#]+/+api/+v1\\.0/'
var tenantApiPattern = '${uriPrefix}${toLower(tenantId)}/api/v1\\.0/'
var pathTransforms = [
  'UrlDecode'
  'Lowercase'
]

// Values that can hold passwords, tokens or authorization codes must not reach the WAF log.
var scrubbedVariables = [
  'QueryStringArgNames'
  'RequestBodyJsonArgNames'
  'RequestBodyPostArgNames'
  'RequestCookieNames'
  'RequestHeaderNames'
  'RequestUri'
]

var useManagedRules = frontDoorSkuName == 'Premium_AzureFrontDoor' && enableManagedWafRules

// The rule set action applies only in Prevention mode. Detection mode logs regardless.
var managedRuleSets = useManagedRules ? [
  {
    ruleSetType: 'Microsoft_DefaultRuleSet'
    ruleSetVersion: '2.1'
    ruleSetAction: 'Block'
  }
  {
    ruleSetType: 'Microsoft_BotManagerRuleSet'
    ruleSetVersion: '1.1'
  }
] : []

resource frontDoorProfile 'Microsoft.Cdn/profiles@2024-09-01' existing = {
  name: frontDoorProfileName
}

resource wafPolicy 'Microsoft.Network/FrontDoorWebApplicationFirewallPolicies@2024-02-01' = {
  name: wafPolicyName
  location: 'Global'
  sku: {
    name: frontDoorSkuName
  }
  properties: {
    policySettings: {
      enabledState: 'Enabled'
      mode: wafMode
      requestBodyCheck: useManagedRules ? 'Enabled' : 'Disabled'
      logScrubbing: {
        state: 'Enabled'
        scrubbingRules: [
          for variable in scrubbedVariables: {
            matchVariable: variable
            selectorMatchOperator: 'EqualsAny'
            state: 'Enabled'
          }
        ]
      }
    }
    customRules: {
      rules: [
        {
          name: 'RateLimitCredentialApi'
          priority: 100
          enabledState: 'Enabled'
          ruleType: 'RateLimitRule'
          rateLimitDurationInMinutes: 1
          rateLimitThreshold: credentialApiRateLimitPerMinute
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestUri'
              operator: 'RegEx'
              negateCondition: false
              matchValue: [
                credentialApiPattern
              ]
              transforms: pathTransforms
            }
            {
              matchVariable: 'RequestMethod'
              operator: 'Equal'
              negateCondition: true
              matchValue: [
                'OPTIONS'
              ]
            }
          ]
        }
        {
          name: 'BlockUnexpectedCredentialApiMethods'
          priority: 110
          enabledState: 'Enabled'
          ruleType: 'MatchRule'
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestUri'
              operator: 'RegEx'
              negateCondition: false
              matchValue: [
                credentialApiPattern
              ]
              transforms: pathTransforms
            }
            {
              matchVariable: 'RequestMethod'
              operator: 'Equal'
              negateCondition: true
              matchValue: allowedCredentialMethods
            }
          ]
        }
        {
          // The portal always uses the tenant ID, so any other tenant segment is unexpected.
          name: 'BlockAlternateTenantPath'
          priority: 120
          enabledState: 'Enabled'
          ruleType: 'MatchRule'
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestUri'
              operator: 'RegEx'
              negateCondition: false
              matchValue: [
                credentialApiPattern
              ]
              transforms: pathTransforms
            }
            {
              matchVariable: 'RequestUri'
              operator: 'RegEx'
              negateCondition: true
              matchValue: [
                tenantApiPattern
              ]
              transforms: pathTransforms
            }
          ]
        }
      ]
    }
    managedRules: {
      managedRuleSets: managedRuleSets
    }
  }
}

resource securityPolicy 'Microsoft.Cdn/profiles/securityPolicies@2024-09-01' = {
  name: 'passkey-waf-policy'
  parent: frontDoorProfile
  properties: {
    parameters: {
      type: 'WebApplicationFirewall'
      wafPolicy: {
        id: wafPolicy.id
      }
      associations: [
        {
          domains: [
            {
              id: customDomainId
            }
          ]
          patternsToMatch: [
            '/*'
          ]
        }
      ]
    }
  }
}

output wafPolicyId string = wafPolicy.id
output wafMode string = wafMode
output managedRulesActive bool = useManagedRules
