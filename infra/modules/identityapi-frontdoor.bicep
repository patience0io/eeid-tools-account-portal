// Public entry point for the identity API: its own Front Door endpoint and WAF policy.
// Works on Front Door Standard, because every rule here is a custom rule.
// It has its own hostname so the API never shares an origin, or sign-in cookies, with login pages.

param frontDoorProfileName string

@allowed([
  'Standard_AzureFrontDoor'
  'Premium_AzureFrontDoor'
])
param frontDoorSkuName string

@description('Default hostname of the identity API function app.')
param functionHostName string

@description('Requests allowed per client IP per minute. Customers behind one office network share an IP. Front Door counts per edge location, so treat this as approximate.')
@minValue(20)
param rateLimitPerMinute int = 100

var suffix = uniqueString(resourceGroup().id, functionHostName)
var pathTransforms = [
  'UrlDecode'
  'Lowercase'
]
var allowedPathPattern = '^(https?://[^/?#]+)?/api/identity(/username|/email|/email/confirm|/password-request)?$'

resource profile 'Microsoft.Cdn/profiles@2024-09-01' existing = {
  name: frontDoorProfileName
}

resource endpoint 'Microsoft.Cdn/profiles/afdEndpoints@2024-09-01' = {
  name: 'identity-${suffix}'
  parent: profile
  location: 'global'
  properties: {
    enabledState: 'Enabled'
  }
}

resource originGroup 'Microsoft.Cdn/profiles/originGroups@2024-09-01' = {
  name: 'identity-api'
  parent: profile
  properties: {
    loadBalancingSettings: {
      sampleSize: 4
      successfulSamplesRequired: 3
    }
  }
}

resource origin 'Microsoft.Cdn/profiles/originGroups/origins@2024-09-01' = {
  name: 'identity-api'
  parent: originGroup
  properties: {
    hostName: functionHostName
    originHostHeader: functionHostName
    httpPort: 80
    httpsPort: 443
    priority: 1
    weight: 1000
    enforceCertificateNameCheck: true
  }
}

// Always in Prevention mode. Only the portal calls this API, so there is no other traffic to tune for.
resource wafPolicy 'Microsoft.Network/FrontDoorWebApplicationFirewallPolicies@2024-02-01' = {
  name: 'identitywaf${suffix}'
  location: 'Global'
  sku: {
    name: frontDoorSkuName
  }
  properties: {
    policySettings: {
      enabledState: 'Enabled'
      mode: 'Prevention'
      requestBodyCheck: 'Disabled'
      logScrubbing: {
        state: 'Enabled'
        scrubbingRules: [
          for variable in ['QueryStringArgNames', 'RequestCookieNames', 'RequestHeaderNames', 'RequestUri']: {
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
          name: 'RateLimitPerIp'
          priority: 100
          enabledState: 'Enabled'
          ruleType: 'RateLimitRule'
          rateLimitDurationInMinutes: 1
          rateLimitThreshold: rateLimitPerMinute
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestUri'
              operator: 'Any'
              negateCondition: false
              matchValue: []
            }
          ]
        }
        {
          name: 'BlockUnexpectedPaths'
          priority: 110
          enabledState: 'Enabled'
          ruleType: 'MatchRule'
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestUri'
              operator: 'RegEx'
              negateCondition: true
              matchValue: [
                allowedPathPattern
              ]
              transforms: pathTransforms
            }
          ]
        }
        {
          name: 'BlockUnexpectedMethods'
          priority: 120
          enabledState: 'Enabled'
          ruleType: 'MatchRule'
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestMethod'
              operator: 'Equal'
              negateCondition: true
              matchValue: [
                'GET'
                'POST'
                'OPTIONS'
              ]
            }
          ]
        }
        {
          // The API needs well under 1 KB. This stops large uploads from reaching it.
          name: 'BlockLargeBodies'
          priority: 130
          enabledState: 'Enabled'
          ruleType: 'MatchRule'
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestHeader'
              selector: 'Content-Length'
              operator: 'RegEx'
              negateCondition: false
              matchValue: [
                '^[0-9]{5,}$'
              ]
            }
          ]
        }
        {
          // Turn away junk before it runs the function. The API still validates every token.
          name: 'BlockRequestsWithoutToken'
          priority: 140
          enabledState: 'Enabled'
          ruleType: 'MatchRule'
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestMethod'
              operator: 'Equal'
              negateCondition: true
              matchValue: [
                'OPTIONS'
              ]
            }
            {
              matchVariable: 'RequestHeader'
              selector: 'Authorization'
              operator: 'BeginsWith'
              negateCondition: true
              matchValue: [
                'bearer ey'
              ]
              transforms: [
                'Lowercase'
              ]
            }
          ]
        }
      ]
    }
    managedRules: {
      managedRuleSets: []
    }
  }
}

resource securityPolicy 'Microsoft.Cdn/profiles/securityPolicies@2024-09-01' = {
  name: 'identity-api-waf'
  parent: profile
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
              id: endpoint.id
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

resource route 'Microsoft.Cdn/profiles/afdEndpoints/routes@2024-09-01' = {
  name: 'identity-api'
  parent: endpoint
  // Attach the WAF first, so the API is never reachable without it.
  dependsOn: [
    origin
    securityPolicy
  ]
  properties: {
    originGroup: {
      id: originGroup.id
    }
    supportedProtocols: [
      'Https'
    ]
    patternsToMatch: [
      '/api/identity'
      '/api/identity/*'
    ]
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Enabled'
    httpsRedirect: 'Disabled'
  }
}

output origin string = 'https://${endpoint.properties.hostName}'
